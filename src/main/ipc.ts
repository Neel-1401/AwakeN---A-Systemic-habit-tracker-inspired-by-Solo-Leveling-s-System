import type Database from 'better-sqlite3';
import { ipcMain, nativeTheme } from 'electron';
import type { IpcChannel, IpcContract, LaunchAtLogin } from '../shared/ipc';
import {
  countDaysToReset,
  createEvent,
  deleteDay,
  deleteEvent,
  listEventsInRange,
  toggleTaskDone,
  updateDay,
  updateEvent,
} from './db/repositories/events';
import { getLogs, toggleLog } from './db/repositories/habitLogs';
import {
  archiveHabit,
  createHabit,
  deleteHabit,
  listHabits,
  restoreHabit,
  updateHabit,
} from './db/repositories/habits';
import { getAppSettings, updateAppSettings } from './db/repositories/settings';
import { seedSampleData } from './devSeed';
import { exportData, exportFileName } from './exportData';
import { dismissNote, listFailed } from './db/repositories/eventSync';
import type { GoogleAuth } from './google/googleAuth';
import { accountChangeFor, linkIfSafe } from './google/linkedAccount';
import type { SyncQueue } from './google/syncQueue';
import {
  parseBoolean,
  parseDayKey,
  parseDayRange,
  parseEventInput,
  parseEventRange,
  parseHabitInput,
  parseId,
  parseOriginalStart,
  parseSettingsChanges,
} from './validation';

/**
 * Handlers receive their arguments as `unknown` on purpose: the type of what the renderer
 * *should* send doesn't prove what it *did* send. Each handler validates before using them.
 * The return type is still checked against IpcContract.
 */
type Handler<C extends IpcChannel> = (
  ...args: unknown[]
) => IpcContract[C]['result'] | Promise<IpcContract[C]['result']>;

function handle<C extends IpcChannel>(channel: C, handler: Handler<C>): void {
  ipcMain.handle(channel, (_event, ...args: unknown[]) => handler(...args));
}

interface IpcOptions {
  /** The window is listening. Returns whether a click on a reminder opened it. */
  windowReady(): boolean;
  getLaunchAtLogin(): LaunchAtLogin;
  setLaunchAtLogin(on: boolean): LaunchAtLogin;
  databasePath: string;
  showDatabase(): void;
  /** Asks where to save the text and writes it there. Returns the path, or null if cancelled. */
  saveFile(name: string, text: string): Promise<string | null>;
  /** Called after habits, ticks or settings change, so the next reminder is worked out again. */
  onHabitsChanged?: () => void;
  /** Development only: shows a sample notification for the Settings "Test reminder" button. */
  testReminder?: () => void;
  /** Development only: registers dev:seedSample (left out of packaged builds). */
  devSeed?: boolean;
  /** Development only: registers google:testConnection. */
  googleTest?: boolean;
}

export function registerIpcHandlers(
  db: Database.Database,
  google: GoogleAuth,
  sync: SyncQueue,
  options: IpcOptions
): void {
  if (options.testReminder) {
    const testReminder = options.testReminder;
    handle('reminders:test', () => testReminder());
  }
  /** Wraps the result of a change to habits, ticks or settings. */
  const changed = <T>(result: T): T => {
    options.onHabitsChanged?.();
    return result;
  };
  if (options.devSeed) {
    handle('dev:seedSample', () => {
      const added = changed(seedSampleData(db));
      sync.notify();
      return added;
    });
  }
  handle('habits:list', () => listHabits(db));
  handle('habits:create', (input) => changed(createHabit(db, parseHabitInput(input))));
  handle('habits:update', (id, input) => changed(updateHabit(db, parseId(id), parseHabitInput(input))));
  handle('habits:archive', (id) => changed(archiveHabit(db, parseId(id))));
  handle('habits:restore', (id) => changed(restoreHabit(db, parseId(id))));
  handle('habits:delete', (id) => changed(deleteHabit(db, parseId(id))));
  handle('habits:toggleLog', (habitId, dayKey) =>
    changed(toggleLog(db, parseId(habitId), parseDayKey(dayKey)))
  );
  handle('habits:getLogs', (from, to) => getLogs(db, ...parseDayRange(from, to)));
  handle('events:listInRange', (from, to) => listEventsInRange(db, ...parseEventRange(from, to)));
  // Each change is saved as 'pending' while a Google account is linked, then pushed soon after.
  handle('events:create', (input) => {
    const event = createEvent(db, parseEventInput(input), new Date(), google.hasAccount());
    sync.kick();
    return event;
  });
  handle('events:update', (id, input, mayResetDays) => {
    const mayReset = mayResetDays === undefined ? false : parseBoolean(mayResetDays);
    const event = updateEvent(db, parseId(id), parseEventInput(input), new Date(), google.hasAccount(), mayReset);
    sync.kick();
    return event;
  });
  handle('events:countDaysToReset', (id, input) => countDaysToReset(db, parseId(id), parseEventInput(input)));
  handle('events:updateDay', (seriesId, originalStart, input) => {
    const start = parseOriginalStart(originalStart);
    const event = updateDay(db, parseId(seriesId), start, parseEventInput(input), new Date(), google.hasAccount());
    sync.kick();
    return event;
  });
  handle('events:deleteDay', (seriesId, originalStart) => {
    deleteDay(db, parseId(seriesId), parseOriginalStart(originalStart), new Date(), google.hasAccount());
    sync.kick();
  });
  handle('events:delete', (id) => {
    deleteEvent(db, parseId(id), new Date(), google.hasAccount());
    sync.kick();
  });
  handle('events:toggleTaskDone', (id, day) => {
    const dayKey = day === undefined || day === null ? undefined : parseDayKey(day);
    const done = toggleTaskDone(db, parseId(id), dayKey, new Date(), google.hasAccount());
    sync.kick();
    return done;
  });
  handle('app:ready', () => options.windowReady());
  handle('app:getLaunchAtLogin', () => options.getLaunchAtLogin());
  handle('app:setLaunchAtLogin', (on) => options.setLaunchAtLogin(parseBoolean(on)));
  handle('data:export', () => options.saveFile(exportFileName(), JSON.stringify(exportData(db), null, 2)));
  handle('data:databasePath', () => options.databasePath);
  handle('data:showDatabase', () => options.showDatabase());
  // No arguments to check: the renderer can only ask, and nothing returned contains a token.
  handle('google:getStatus', () => google.getStatus());
  handle('google:connect', async () => {
    // Reconnecting after an expired sign-in keeps syncing as before; a new connection asks first.
    const wasLinked = google.hasAccount();
    const status = await google.connect();
    if (status.state === 'connected') {
      linkIfSafe(db, status.email);
      // A different account than the events belong to: the window asks first (accountChange).
      if (!accountChangeFor(db, status.email) && !wasLinked) sync.offerUpload();
      sync.connectionChanged();
    }
    return status;
  });
  handle('google:cancelConnect', () => google.cancelConnect());
  handle('google:disconnect', () => google.disconnect());
  if (options.googleTest) handle('google:testConnection', () => google.testConnection());
  handle('sync:getStatus', () => sync.getStatus());
  handle('sync:listFailed', () => listFailed(db));
  handle('sync:retry', (id) => sync.retry(parseId(id)));
  handle('sync:answerUpload', (upload) => sync.answerUpload(parseBoolean(upload)));
  handle('sync:uploadLocal', () => sync.uploadLocal());
  handle('sync:now', () => sync.syncNow());
  handle('sync:dismissNote', (id) => {
    dismissNote(db, parseId(id));
    sync.notify();
  });
  handle('sync:resolveAccountChange', async (unlink) => {
    const change = accountChangeFor(db, google.isConnected() ? google.accountEmail() : null);
    if (!change) return;
    if (parseBoolean(unlink)) sync.unlinkAccount(change.connected);
    // Cancel: the new account is disconnected (and revoked); the events stay linked to the old one.
    else await google.disconnect();
  });
  handle('settings:get', () => getAppSettings(db));
  handle('settings:update', (changes) => {
    const parsed = parseSettingsChanges(changes);
    const settings = changed(updateAppSettings(db, parsed));
    // themeSource drives the window frame and the renderer's prefers-color-scheme together.
    if (parsed.theme) nativeTheme.themeSource = settings.theme;
    return settings;
  });
}
