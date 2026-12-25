import type Database from 'better-sqlite3';
import { Notification, powerMonitor } from 'electron';
import { checkReminders, nextReminderAt } from './reminderCheck';
import { startReminderTimer, type ReminderTimer } from './reminderTimer';

/**
 * Shows a quiet desktop notification. Clicking it calls `onClick`.
 * Notifications are kept in a set until clicked: if the object were garbage-collected, a click
 * on the toast (even later, from the Windows notification centre) would do nothing.
 */
const live = new Set<Notification>();

export function showNotification(title: string, body: string, onClick: () => void, onShown?: () => void): void {
  const notification = new Notification({ title, body, silent: true });
  live.add(notification);
  notification.on('click', () => {
    live.delete(notification);
    onClick();
  });
  if (onShown) notification.on('show', onShown);
  notification.on('failed', (_event, error) => {
    live.delete(notification);
    console.warn(`Notification failed: ${error}`);
  });
  notification.show();
}

/**
 * Shows habit reminders when they're due. One timer waits for the next one (see startReminderTimer);
 * it's set again when the computer wakes, since timers don't run while it's asleep. Call recheck()
 * after habits, ticks or settings change.
 */
export function startReminderScheduler(db: Database.Database, onClick: () => void): ReminderTimer {
  if (!Notification.isSupported()) {
    console.warn('Desktop notifications are not supported here, so habit reminders will not show.');
    return { recheck: () => {}, stop: () => {} };
  }
  const timer = startReminderTimer(
    () => {
      for (const notice of checkReminders(db)) showNotification(notice.title, notice.body, onClick);
    },
    (now) => nextReminderAt(db, now),
  );
  powerMonitor.on('resume', timer.recheck);
  return {
    recheck: timer.recheck,
    stop: () => {
      timer.stop();
      powerMonitor.off('resume', timer.recheck);
    },
  };
}
