import type Database from 'better-sqlite3';
import { subDays } from 'date-fns';
import { toDay } from '../core/dates';
import { groupLogsByHabit } from '../core/history';
import { keysForDay, nextReminderCheck, remindersDue } from '../core/reminders';
import { formatTime } from '../shared/format';
import { getLogs } from './db/repositories/habitLogs';
import { listHabits } from './db/repositories/habits';
import { getAppSettings, getSetting, setSetting } from './db/repositories/settings';

/** Setting row holding the keys of reminders already shown today, as a JSON array. */
export const FIRED_KEYS_SETTING = 'firedReminderKeys';

export interface ReminderNotice {
  key: string;
  habitId: string;
  title: string;
  body: string;
}

/** Today's fired keys. Keys from earlier days are ignored (and dropped on the next save). */
export function loadFiredKeys(db: Database.Database, day: string): string[] {
  try {
    const stored: unknown = JSON.parse(getSetting(db, FIRED_KEYS_SETTING) ?? '[]');
    return Array.isArray(stored) ? keysForDay(stored.filter((key) => typeof key === 'string'), day) : [];
  } catch {
    return [];
  }
}

/** Habits, and seven days of logs: enough for "done today" and "weekly habit done this week". */
function loadHabits(db: Database.Database, now: Date) {
  return { habits: listHabits(db), logs: groupLogsByHabit(getLogs(db, toDay(subDays(now, 7)), toDay(now))) };
}

/** When the next reminder is due (or midnight), or null while habit notifications are off. */
export function nextReminderAt(db: Database.Database, now: Date): Date | null {
  const settings = getAppSettings(db);
  if (!settings.habitNotifications) return null;
  const { habits, logs } = loadHabits(db, now);
  return nextReminderCheck(habits, (id) => logs.get(id) ?? [], now, settings.weekStartsOn);
}

/** Reminders due now that haven't been shown yet. Nothing when habit notifications are off. */
export function dueReminders(db: Database.Database, now = new Date()): ReminderNotice[] {
  const settings = getAppSettings(db);
  if (!settings.habitNotifications) return [];

  const { habits, logs } = loadHabits(db, now);
  const shown = new Set(loadFiredKeys(db, toDay(now)));
  const names = new Map(habits.map((habit) => [habit.id, habit.name]));
  return remindersDue(habits, logs, now, shown, settings.weekStartsOn).map((reminder) => ({
    key: reminder.key,
    habitId: reminder.habitId,
    title: names.get(reminder.habitId) ?? 'Habit reminder',
    body: `${formatTime(reminder.time)} · not done yet today`,
  }));
}

/** Remembers a reminder as shown, so it appears once even across restarts. */
export function markReminderShown(db: Database.Database, key: string, now = new Date()): void {
  const keys = new Set(loadFiredKeys(db, toDay(now))).add(key);
  setSetting(db, FIRED_KEYS_SETTING, JSON.stringify([...keys]), now);
}

/** Windows reported a failure after all, so it hasn't been shown. */
export function unmarkReminderShown(db: Database.Database, key: string, now = new Date()): void {
  const keys = loadFiredKeys(db, toDay(now));
  if (!keys.includes(key)) return;
  setSetting(db, FIRED_KEYS_SETTING, JSON.stringify(keys.filter((other) => other !== key)), now);
}
