import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { app, BrowserWindow, dialog, nativeTheme, net, powerMonitor, safeStorage, shell } from 'electron';
import { MainEvents } from '../shared/ipc';
import { openDatabase } from './db';
import { watchEventChanges } from './db/eventChanges';
import { getAppSettings } from './db/repositories/settings';
import { loadGoogleConfig } from './google/config';
import { GoogleAuth } from './google/googleAuth';
import { accountChangeFor, linkIfSafe } from './google/linkedAccount';
import { SyncQueue } from './google/syncQueue';
import { createTokenStore } from './google/tokenStore';
import { registerIpcHandlers } from './ipc';
import { showNotification, startReminderScheduler } from './reminderScheduler';

// Windows groups and names notifications by this ID. Without it, toasts can be missing or show
// "electron.app.Electron". Phase 8's installer must use the same ID (electron-builder appId).
if (process.platform === 'win32') app.setAppUserModelId('com.neel.awaken');

let mainWindow: BrowserWindow | null = null;

function resolveMigrationsDir(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'migrations')
    : path.join(app.getAppPath(), 'migrations');
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 360,
    minHeight: 560,
    title: 'AwakeN',
    // Close to --back, so the window doesn't flash white before the page paints.
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#000405' : '#F7FEFC',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  }
}

/** Asks where to save a JSON file, then writes it. Returns the path, or null if cancelled. */
async function saveJson(name: string, text: string): Promise<string | null> {
  const options = {
    title: 'Export AwakeN data',
    defaultPath: path.join(app.getPath('documents'), name),
    filters: [{ name: 'JSON', extensions: ['json'] }],
  };
  const { canceled, filePath } = mainWindow
    ? await dialog.showSaveDialog(mainWindow, options)
    : await dialog.showSaveDialog(options);
  if (canceled || !filePath) return null;
  await writeFile(filePath, text, 'utf8');
  return filePath;
}

/** Brings the window to the front on the Today tab (used when a reminder is clicked). */
function showToday(): void {
  if (!mainWindow) createWindow();
  const window = mainWindow!;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
  window.webContents.send(MainEvents.showToday);
}

app.whenReady().then(() => {
  const dbPath = path.join(app.getPath('userData'), 'awaken.db');
  let db: ReturnType<typeof openDatabase>;
  try {
    db = openDatabase(dbPath, resolveMigrationsDir());
  } catch (error) {
    // Otherwise the app would keep running with no window and no explanation.
    dialog.showErrorBox(
      'AwakeN can’t open its database',
      `${error instanceof Error ? error.message : String(error)}\n\nNothing was changed. The database is at:\n${dbPath}`,
    );
    app.quit();
    return;
  }

  // Apply the saved theme before the window opens.
  nativeTheme.themeSource = getAppSettings(db).theme;
  // Created below; GoogleAuth tells it about connection changes from the start.
  let sync: SyncQueue | null = null;
  const google = new GoogleAuth({
    // Development: the project folder's .env. Packaged builds are sorted out in Phase 8.
    config: loadGoogleConfig(path.join(app.getAppPath(), '.env')),
    // Encrypted with safeStorage, next to the database but never inside it.
    store: createTokenStore(path.join(app.getPath('userData'), 'google-account.bin'), safeStorage),
    openExternal: (url) => shell.openExternal(url),
    onStatus: (status) => {
      mainWindow?.webContents.send(MainEvents.googleStatus, status);
      sync?.connectionChanged();
    },
  });

  // Phase 6 databases don't know their account yet: it's the one signed in now.
  linkIfSafe(db, google.accountEmail());
  const accountChange = () => accountChangeFor(db, google.isConnected() ? google.accountEmail() : null);

  sync = new SyncQueue({
    db,
    transport: google,
    connection: () => {
      if (!google.isConnected()) return google.hasAccount() ? 'needs-reconnect' : 'off';
      return accountChange() ? 'account-changed' : 'on';
    },
    accountChange,
    isOnline: () => net.isOnline(),
    eventsVersion: watchEventChanges(db),
    onStatus: (status) => mainWindow?.webContents.send(MainEvents.syncStatus, status),
  });
  const queue = sync;

  const reminders = startReminderScheduler(db, showToday);
  registerIpcHandlers(db, google, queue, {
    databasePath: dbPath,
    showDatabase: () => shell.showItemInFolder(dbPath),
    saveFile: saveJson,
    onHabitsChanged: reminders.recheck,
    devSeed: !app.isPackaged,
    googleTest: !app.isPackaged,
    testReminder: app.isPackaged
      ? undefined
      : () => showNotification('Test reminder', '6:00 PM · not done yet today', showToday),
  });

  createWindow();
  // Finds out early if Google has dropped the sign-in; Settings then shows "Reconnect".
  // Then fetches Google's changes and pushes anything still waiting from last time; after that it
  // pushes every 2 minutes and fetches every 10.
  void google.verifyStoredSignIn().finally(() => queue.start());
  // Timers don't run while the computer sleeps, and the network is often back on waking.
  powerMonitor.on('resume', () => void queue.syncNow());

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
