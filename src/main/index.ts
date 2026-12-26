import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { app, BrowserWindow, dialog, nativeTheme, net, powerMonitor, safeStorage, shell } from 'electron';
import { MainEvents } from '../shared/ipc';
import { openDatabase } from './db';
import { watchEventChanges } from './db/eventChanges';
import { getAppSettings, getSetting, setSetting } from './db/repositories/settings';
import { loadGoogleConfig } from './google/config';
import { GoogleAuth } from './google/googleAuth';
import { accountChangeFor, linkIfSafe } from './google/linkedAccount';
import { SyncQueue } from './google/syncQueue';
import { createTokenStore } from './google/tokenStore';
import { registerIpcHandlers } from './ipc';
import { getLaunchAtLogin, HIDDEN_ARG, setLaunchAtLogin } from './launchAtLogin';
import { showNotification, startReminderScheduler } from './reminderScheduler';
import { createTray } from './tray';

// Windows groups and names notifications by this ID. Without it, toasts can be missing or show
// "electron.app.Electron". Phase 8's installer must use the same ID (electron-builder appId).
if (process.platform === 'win32') app.setAppUserModelId('com.neel.awaken');

let mainWindow: BrowserWindow | null = null;
/** The page in the window has loaded and is listening for messages. */
let windowReady = false;
/** A reminder was clicked before that, so the page is told once it's ready. */
let showTodayWhenReady = false;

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
  // The window is destroyed, not hidden, so its memory is freed while AwakeN is in the tray.
  mainWindow.on('closed', () => {
    mainWindow = null;
    windowReady = false;
    showTodayWhenReady = false;
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  }
}

/** Set once you've been told that closing the window leaves AwakeN in the tray. */
const TRAY_NOTICE_KEY = 'trayNoticeShown';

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

/** Brings the window to the front, opening it again if it was closed. */
function showWindow(): void {
  if (!mainWindow) createWindow();
  const window = mainWindow!;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

/** The same, on the Today tab (used when a reminder is clicked). */
function showToday(): void {
  showWindow();
  if (windowReady) mainWindow!.webContents.send(MainEvents.showToday);
  else showTodayWhenReady = true;
}

function start(): void {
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
    onStatus: (status) => {
      mainWindow?.webContents.send(MainEvents.syncStatus, status);
      updateTray?.(status);
    },
  });
  const queue = sync;

  let updateTray: ReturnType<typeof createTray> | null = null;
  try {
    updateTray = createTray(queue.getStatus(), {
      open: showWindow,
      syncNow: () => void queue.syncNow(),
      quit: () => app.quit(),
    });
  } catch (error) {
    // Without an icon there's no way back to a closed window, so closing it quits (see below).
    console.warn('The tray icon could not be shown:', error);
  }

  const reminders = startReminderScheduler(db, showToday);
  registerIpcHandlers(db, google, queue, {
    windowReady: () => {
      windowReady = true;
      const showToday = showTodayWhenReady;
      showTodayWhenReady = false;
      return showToday;
    },
    getLaunchAtLogin: () => getLaunchAtLogin(app),
    setLaunchAtLogin: (on) => setLaunchAtLogin(app, on),
    databasePath: dbPath,
    showDatabase: () => shell.showItemInFolder(dbPath),
    saveFile: saveJson,
    onHabitsChanged: reminders.recheck,
    devSeed: !app.isPackaged,
    googleTest: !app.isPackaged,
    testReminder: app.isPackaged
      ? undefined
      : () =>
          showNotification({
            title: 'Test reminder',
            body: '6:00 PM · not done yet today',
            sound: getAppSettings(db).reminderSound,
            onClick: showToday,
          }),
  });

  // Started by Windows at login: only the tray icon.
  if (!process.argv.includes(HIDDEN_ARG) || !updateTray) createWindow();
  // Finds out early if Google has dropped the sign-in; Settings then shows "Reconnect".
  // Then fetches Google's changes and pushes anything still waiting from last time; after that it
  // pushes every 2 minutes and fetches every 10.
  void google.verifyStoredSignIn().finally(() => queue.start());
  // Timers don't run while the computer sleeps, and the network is often back on waking.
  powerMonitor.on('resume', () => void queue.syncNow());

  // Opening AwakeN again shows this one. Windows starting it at login doesn't need the window.
  app.on('second-instance', (_event, argv) => {
    if (!argv.includes(HIDDEN_ARG)) showWindow();
  });

  // Not sent when quitting, so Quit in the tray always gets through.
  app.on('window-all-closed', () => {
    if (!updateTray || !getAppSettings(db).closeToTray) {
      app.quit();
      return;
    }
    if (getSetting(db, TRAY_NOTICE_KEY)) return;
    showNotification({
      title: 'AwakeN is still running',
      body: 'Reminders and sync keep working. Click the hexagon in the tray to open it, or right-click it to quit.',
      sound: false,
      onClick: showWindow,
      onShown: () => setSetting(db, TRAY_NOTICE_KEY, '1'),
    });
  });
}

// One copy at a time: two would send every reminder twice and sync over each other.
if (app.requestSingleInstanceLock()) void app.whenReady().then(start);
else app.quit();
