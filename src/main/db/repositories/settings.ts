import type Database from 'better-sqlite3';
import { DEFAULT_LOOK, parseLook, type Look } from '../../../core/theme';
import type { AppSettings } from '../../../shared/ipc';
import { prepare } from '../prepare';

export const DEFAULT_SETTINGS: AppSettings = {
  // The design is made for dark first; light and following Windows are one click away.
  theme: 'dark',
  weekStartsOn: 1,
  habitsView: 'today',
  habitNotifications: true,
  reminderSound: true,
  closeToTray: true,
  look: DEFAULT_LOOK,
};

const KEYS = {
  theme: 'theme',
  weekStartsOn: 'weekStartsOn',
  habitsView: 'habitsView',
  habitNotifications: 'habitNotifications',
  reminderSound: 'reminderSound',
  closeToTray: 'closeToTray',
  look: 'look',
} as const;

export function getSetting(db: Database.Database, key: string): string | null {
  const row = prepare(db, 'SELECT value FROM settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row?.value ?? null;
}

export function setSetting(db: Database.Database, key: string, value: string, now = new Date()): void {
  prepare(
    db,
    `INSERT INTO settings (key, value, updatedAt) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updatedAt = excluded.updatedAt`
  ).run(key, value, now.toISOString());
}

function getLook(db: Database.Database): Look {
  const stored = getSetting(db, KEYS.look);
  if (!stored) return DEFAULT_LOOK;
  try {
    return parseLook(JSON.parse(stored)) ?? DEFAULT_LOOK;
  } catch {
    return DEFAULT_LOOK;
  }
}

/** Stored values that are missing or unrecognised fall back to the defaults. */
export function getAppSettings(db: Database.Database): AppSettings {
  const theme = getSetting(db, KEYS.theme);
  const weekStartsOn = getSetting(db, KEYS.weekStartsOn);
  const habitsView = getSetting(db, KEYS.habitsView);
  const habitNotifications = getSetting(db, KEYS.habitNotifications);
  const reminderSound = getSetting(db, KEYS.reminderSound);
  const closeToTray = getSetting(db, KEYS.closeToTray);
  return {
    theme: theme === 'light' || theme === 'dark' || theme === 'system' ? theme : DEFAULT_SETTINGS.theme,
    weekStartsOn: weekStartsOn === '0' ? 0 : weekStartsOn === '1' ? 1 : DEFAULT_SETTINGS.weekStartsOn,
    habitsView:
      habitsView === 'today' || habitsView === 'month' || habitsView === 'year'
        ? habitsView
        : DEFAULT_SETTINGS.habitsView,
    habitNotifications:
      habitNotifications === '0' ? false : habitNotifications === '1' ? true : DEFAULT_SETTINGS.habitNotifications,
    reminderSound: reminderSound === '0' ? false : reminderSound === '1' ? true : DEFAULT_SETTINGS.reminderSound,
    closeToTray: closeToTray === '0' ? false : closeToTray === '1' ? true : DEFAULT_SETTINGS.closeToTray,
    look: getLook(db),
  };
}

export function updateAppSettings(
  db: Database.Database,
  changes: Partial<AppSettings>,
  now = new Date()
): AppSettings {
  db.transaction(() => {
    if (changes.look !== undefined) setSetting(db, KEYS.look, JSON.stringify(changes.look), now);
    if (changes.theme !== undefined) setSetting(db, KEYS.theme, changes.theme, now);
    if (changes.weekStartsOn !== undefined) {
      setSetting(db, KEYS.weekStartsOn, String(changes.weekStartsOn), now);
    }
    if (changes.habitsView !== undefined) setSetting(db, KEYS.habitsView, changes.habitsView, now);
    if (changes.habitNotifications !== undefined) {
      setSetting(db, KEYS.habitNotifications, changes.habitNotifications ? '1' : '0', now);
    }
    if (changes.reminderSound !== undefined) {
      setSetting(db, KEYS.reminderSound, changes.reminderSound ? '1' : '0', now);
    }
    if (changes.closeToTray !== undefined) {
      setSetting(db, KEYS.closeToTray, changes.closeToTray ? '1' : '0', now);
    }
  })();
  return getAppSettings(db);
}
