import type { AreaId } from '../core/areas';
import type { WeekStartsOn } from '../core/dates';
import type { HabitColor } from '../core/palette';
import type { RepeatChoice } from '../core/recurrence';
import type { Look } from '../core/theme';
import type { CalendarEvent, Habit, HabitLog } from '../core/types';

/** What the New/Edit habit dialog sends. Create and update take the same shape. */
export interface HabitInput {
  name: string;
  color: HabitColor;
  /** The part of the hexagon. null: none. Left out of an update: keeps the one it has. */
  area?: AreaId | null;
  frequency: Habit['frequency'];
  /** Required (and non-empty) when frequency is 'weekdays', ignored otherwise. */
  weekdays?: number[];
  /** 'HH:mm' in local time, or null for no reminder. */
  reminderTime: string | null;
}

/**
 * What the event dialog sends. Create and update take the same shape.
 * Timed events: startAt / endAt are ISO date-times (stored as UTC).
 * All-day events: startAt / endAt are 'YYYY-MM-DD', with endAt exclusive (a one-day event on the
 * 9th is 9th → 10th).
 */
export interface EventInput {
  title: string;
  description: string | null;
  kind: CalendarEvent['kind'];
  allDay: boolean;
  startAt: string;
  endAt: string;
  /**
   * null = doesn't repeat. Stored as Google's RRULE text.
   * 'custom' (updates only) keeps the event's existing rule unchanged, so saving an event whose
   * rule the app can't edit never drops its repeats.
   */
  repeat: RepeatChoice | null;
  /**
   * Minutes before the start. Sent to Google as popup reminders. null: keep Google's default
   * reminders (for events that came from Google that way).
   */
  reminderMinutes: number[] | null;
}

/** One occurrence of an event in a date range, as the calendar views draw it. */
export interface EventOccurrenceDto {
  event: CalendarEvent;
  /** The local day this occurrence starts on. Pass it to toggleTaskDone for repeating tasks. */
  day: string;
  /** Timed: UTC ISO. All-day: day key. */
  startAt: string;
  /** Timed: UTC ISO. All-day: day key, exclusive. */
  endAt: string;
  /** Tasks: whether this occurrence is done. Always false for events. */
  done: boolean;
  /** Repeating items: the whole series (the same as event, unless this day was changed). null: one-off. */
  series: CalendarEvent | null;
  /** Repeating items: when this day was meant to start. Pass it with series.id to change only this day. */
  originalStart: string | null;
}

export type ThemeSetting = 'system' | 'light' | 'dark';
export type HabitsView = 'today' | 'month' | 'year';

export interface AppSettings {
  theme: ThemeSetting;
  /** 1 = Monday, 0 = Sunday */
  weekStartsOn: WeekStartsOn;
  /** The Habits tab that was open last. */
  habitsView: HabitsView;
  /** Show desktop notifications for habit reminders. */
  habitNotifications: boolean;
  /** Play the Windows notification sound with them. */
  reminderSound: boolean;
  /** Closing the window keeps AwakeN running in the tray. Off: closing it quits. */
  closeToTray: boolean;
  /** Colours, colour profiles and effects. Always sent and saved whole. */
  look: Look;
}

export interface LaunchAtLogin {
  /** Only the installed app can start at login, never a development version. */
  available: boolean;
  on: boolean;
}

/**
 * The Google Calendar connection as Settings shows it. Tokens never leave main: this only says
 * which account is connected and whether its sign-in still works.
 */
export type GoogleStatus = {
  /** A one-off message about what just happened, e.g. "Google sign-in was cancelled." */
  notice?: string;
} & (
  /** .env has no GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET, so sign-in can't start. */
  | { state: 'not-configured'; /** Where that file goes. */ envFile?: string }
  | { state: 'not-connected' }
  /** The sign-in page is open in the browser and AwakeN is waiting for Google's reply. */
  | { state: 'connecting' }
  | { state: 'connected'; email: string }
  /** Google refused the stored sign-in: revoked, or a Testing-mode token older than ~7 days. */
  | { state: 'needs-reconnect'; email: string }
);

export type GoogleState = GoogleStatus['state'];

/**
 * Syncing with Google, as the Calendar toolbar and Settings show it.
 * Built in main from the database and the sync queue; contains no event contents.
 */
export interface SyncStatus {
  /**
   * 'off': Google isn't connected, nothing syncs. 'needs-reconnect': paused until you reconnect.
   * 'account-changed': a different Google account was connected; paused until you choose (see
   * accountChange).
   */
  connection: 'off' | 'on' | 'needs-reconnect' | 'account-changed';
  /** Changes (including deletes) waiting to reach Google. */
  pending: number;
  /** Events Google refused; each has an error message (see sync:listFailed). */
  failed: number;
  /** Events changed in both places, with a note on which version was overwritten. */
  conflicts: number;
  /** When everything waiting last reached Google. ISO, or null if never. */
  lastSyncedAt: string | null;
  /** When changes were last fetched from Google. ISO, or null if never. */
  lastPulledAt: string | null;
  /** Google refused the last fetch of changes (not just offline). Tried again in 10 minutes. */
  pullError: string | null;
  /** A sync pass is running right now. */
  syncing: boolean;
  /** Set while connection is 'account-changed'. */
  accountChange: { linked: string; connected: string } | null;
  /** The last try couldn't reach Google. Changes wait and go when it's back. */
  offline: boolean;
  /** Just connected with this many existing events: ask whether to upload them. */
  uploadOffer: number | null;
  /** Events only in AwakeN (made before connecting, or "Not now"). */
  localOnly: number;
  /** Goes up whenever a calendar item changes, here or through a sync: time to load them again. */
  eventsVersion: number;
}

/**
 * One event that failed to sync, or changed in both places, for the list behind
 * "1 event failed to sync" / "1 sync conflict".
 */
export interface FailedSyncItem {
  id: string;
  title: string;
  /** Timed: UTC ISO. All-day: day key. */
  startAt: string;
  allDay: boolean;
  /** Deleted in AwakeN (and Google refused the delete, if it failed). */
  deleted: boolean;
  /** The error, or for a conflict the note on which version was overwritten. */
  error: string;
  /** true: synced, but changed in both places (dismiss the note). false: failed (retry). */
  conflict: boolean;
}

/** Result of the dev-only "Test connection" button. */
export interface GoogleTestResult {
  ok: boolean;
  message: string;
}

/**
 * Every IPC channel, with the arguments the renderer sends and what main sends back.
 * Preload and main are both typed from this one map, so they can't drift apart.
 */
export interface IpcContract {
  'habits:list': { args: []; result: Habit[] };
  'habits:create': { args: [input: HabitInput]; result: Habit };
  'habits:update': { args: [id: string, input: HabitInput]; result: Habit };
  'habits:archive': { args: [id: string]; result: Habit };
  'habits:restore': { args: [id: string]; result: Habit };
  'habits:delete': { args: [id: string]; result: void };
  /** Completes the day, or undoes it if already complete. Returns the log after the change. */
  'habits:toggleLog': { args: [habitId: string, dayKey: string]; result: HabitLog };
  /** Live completions from fromDayKey to toDayKey inclusive, for habits that aren't deleted. */
  'habits:getLogs': { args: [fromDayKey: string, toDayKey: string]; result: HabitLog[] };
  'settings:get': { args: []; result: AppSettings };
  /** Changes only the fields given. Returns all settings after the change. */
  'settings:update': { args: [changes: Partial<AppSettings>]; result: AppSettings };
  /** Occurrences overlapping fromDayKey..toDayKey (inclusive, local days), repeats expanded. */
  'events:listInRange': { args: [fromDayKey: string, toDayKey: string]; result: EventOccurrenceDto[] };
  'events:create': { args: [input: EventInput]; result: CalendarEvent };
  /**
   * Repeating events: changes the whole series. Refused if events:countDaysToReset isn't 0, unless
   * mayResetDays is true (you were asked).
   */
  'events:update': { args: [id: string, input: EventInput, mayResetDays?: boolean]; result: CalendarEvent };
  /** How many changed or deleted days saving this over the whole series would reset. */
  'events:countDaysToReset': { args: [id: string, input: EventInput]; result: number };
  /** Changes one day of a repeating event. originalStart: when that day was meant to start. */
  'events:updateDay': { args: [seriesId: string, originalStart: string, input: EventInput]; result: CalendarEvent };
  /** Deletes one day of a repeating event. */
  'events:deleteDay': { args: [seriesId: string, originalStart: string]; result: void };
  /** Soft delete. Repeating events: deletes the whole series. */
  'events:delete': { args: [id: string]; result: void };
  /** Tasks only. Repeating tasks need the occurrence day. Returns whether it's done afterwards. */
  'events:toggleTaskDone': { args: [id: string, occurrenceDay?: string]; result: boolean };
  /** Development builds only: shows a sample reminder notification straight away. */
  'reminders:test': { args: []; result: void };
  /** Development builds only: fills an empty database with sample habits and events. */
  'dev:seedSample': { args: []; result: { habits: number; events: number } };
  /** The window is listening. True if it was opened by clicking a reminder: show the Today tab. */
  'app:ready': { args: []; result: boolean };
  'app:getLaunchAtLogin': { args: []; result: LaunchAtLogin };
  'app:setLaunchAtLogin': { args: [on: boolean]; result: LaunchAtLogin };
  /** Asks where to save, then writes everything as JSON. Returns the path, or null if cancelled. */
  'data:export': { args: []; result: string | null };
  'data:databasePath': { args: []; result: string };
  /** Opens the database's folder with the file selected. */
  'data:showDatabase': { args: []; result: void };
  'google:getStatus': { args: []; result: GoogleStatus };
  /**
   * Opens Google's sign-in page in the browser and resolves once the user comes back, gives up,
   * or 5 minutes pass. Statuses along the way also arrive through onGoogleStatus.
   */
  'google:connect': { args: []; result: GoogleStatus };
  /** Stops waiting for a sign-in started by google:connect. */
  'google:cancelConnect': { args: []; result: void };
  /** Revokes access with Google and forgets the sign-in. Local events are left alone. */
  'google:disconnect': { args: []; result: GoogleStatus };
  /** Development builds only: lists one upcoming event from the primary calendar. */
  'google:testConnection': { args: []; result: GoogleTestResult };
  'sync:getStatus': { args: []; result: SyncStatus };
  'sync:listFailed': { args: []; result: FailedSyncItem[] };
  /** Puts a failed event back in the queue and tries it straight away. */
  'sync:retry': { args: [id: string]; result: void };
  /** The answer to "Upload N existing events?": true uploads them, false leaves them local. */
  'sync:answerUpload': { args: [upload: boolean]; result: void };
  /** Settings: uploads every event that's only in AwakeN. Returns how many were queued. */
  'sync:uploadLocal': { args: []; result: number };
  /** "Sync now": fetches changes from Google, then sends what's waiting. Resolves when done. */
  'sync:now': { args: []; result: void };
  /** Removes a conflict note from an event (the event itself isn't changed). */
  'sync:dismissNote': { args: [id: string]; result: void };
  /**
   * The answer to "A different Google account was connected": true unlinks every event from the
   * old account (they stay in AwakeN, local only); false disconnects the new account.
   */
  'sync:resolveAccountChange': { args: [unlink: boolean]; result: void };
}

/** Messages main sends to the window (the other direction from IpcContract). */
export const MainEvents = {
  /** A reminder notification was clicked: show the Today tab. */
  showToday: 'app:showToday',
  /** The Google connection changed (sent with the new GoogleStatus). */
  googleStatus: 'google:status',
  /** Push sync progressed: counts or an event's syncState changed (sent with the SyncStatus). */
  syncStatus: 'sync:status',
} as const;

export type IpcChannel = keyof IpcContract;

/** What the renderer sees as `window.api`. */
export interface AwakenApi {
  habits: {
    list(): Promise<Habit[]>;
    create(input: HabitInput): Promise<Habit>;
    update(id: string, input: HabitInput): Promise<Habit>;
    archive(id: string): Promise<Habit>;
    restore(id: string): Promise<Habit>;
    delete(id: string): Promise<void>;
    toggleLog(habitId: string, dayKey: string): Promise<HabitLog>;
    getLogs(fromDayKey: string, toDayKey: string): Promise<HabitLog[]>;
  };
  settings: {
    get(): Promise<AppSettings>;
    update(changes: Partial<AppSettings>): Promise<AppSettings>;
  };
  calendar: {
    listInRange(fromDayKey: string, toDayKey: string): Promise<EventOccurrenceDto[]>;
    create(input: EventInput): Promise<CalendarEvent>;
    update(id: string, input: EventInput, mayResetDays?: boolean): Promise<CalendarEvent>;
    countDaysToReset(id: string, input: EventInput): Promise<number>;
    updateDay(seriesId: string, originalStart: string, input: EventInput): Promise<CalendarEvent>;
    deleteDay(seriesId: string, originalStart: string): Promise<void>;
    delete(id: string): Promise<void>;
    toggleTaskDone(id: string, occurrenceDay?: string): Promise<boolean>;
  };
  reminders: {
    /** Development builds only. */
    test(): Promise<void>;
  };
  dev: {
    /** Development builds only. Refuses unless there are no habits and no events. */
    seedSample(): Promise<{ habits: number; events: number }>;
  };
  app: {
    ready(): Promise<boolean>;
    getLaunchAtLogin(): Promise<LaunchAtLogin>;
    setLaunchAtLogin(on: boolean): Promise<LaunchAtLogin>;
  };
  data: {
    export(): Promise<string | null>;
    databasePath(): Promise<string>;
    showDatabase(): Promise<void>;
  };
  google: {
    getStatus(): Promise<GoogleStatus>;
    connect(): Promise<GoogleStatus>;
    cancelConnect(): Promise<void>;
    disconnect(): Promise<GoogleStatus>;
    /** Development builds only. */
    testConnection(): Promise<GoogleTestResult>;
  };
  sync: {
    getStatus(): Promise<SyncStatus>;
    listFailed(): Promise<FailedSyncItem[]>;
    retry(id: string): Promise<void>;
    answerUpload(upload: boolean): Promise<void>;
    uploadLocal(): Promise<number>;
    syncNow(): Promise<void>;
    dismissNote(id: string): Promise<void>;
    resolveAccountChange(unlink: boolean): Promise<void>;
  };
  events: {
    /** Calls `listener` when main asks for the Today tab. Returns a function that unsubscribes. */
    onShowToday(listener: () => void): () => void;
    /** Calls `listener` whenever the Google connection changes. Returns an unsubscribe function. */
    onGoogleStatus(listener: (status: GoogleStatus) => void): () => void;
    /** Calls `listener` whenever push sync changes something. Returns an unsubscribe function. */
    onSyncStatus(listener: (status: SyncStatus) => void): () => void;
  };
}
