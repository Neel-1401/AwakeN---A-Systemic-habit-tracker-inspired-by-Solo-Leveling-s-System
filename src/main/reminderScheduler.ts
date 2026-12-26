import type Database from 'better-sqlite3';
import { Notification, powerMonitor } from 'electron';
import { getAppSettings } from './db/repositories/settings';
import { createReminderDelivery } from './reminderDelivery';
import { startReminderTimer, type ReminderTimer } from './reminderTimer';

/**
 * Shows a desktop notification. Clicking it calls `onClick`.
 * Notifications are kept in a set until clicked: if the object were garbage-collected, a click
 * on the toast (even later, from the Windows notification centre) would do nothing.
 */
const live = new Set<Notification>();

export interface NotificationOptions {
  title: string;
  body: string;
  /** Plays the normal Windows notification sound. */
  sound: boolean;
  onClick(): void;
  /** Windows accepted it. */
  onShown?(): void;
  onFailed?(): void;
}

export function showNotification({ title, body, sound, onClick, onShown, onFailed }: NotificationOptions): void {
  const notification = new Notification({ title, body, silent: !sound });
  live.add(notification);
  notification.on('click', () => {
    live.delete(notification);
    onClick();
  });
  if (onShown) notification.on('show', onShown);
  notification.on('failed', (_event, error) => {
    live.delete(notification);
    console.warn(`Notification failed: ${error}`);
    onFailed?.();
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
  const delivery = createReminderDelivery(
    db,
    ({ title, body }, { shown, failed }) =>
      showNotification({
        title,
        body,
        sound: getAppSettings(db).reminderSound,
        onClick,
        onShown: shown,
        onFailed: failed,
      }),
    () => timer.recheck(),
  );
  const timer = startReminderTimer(delivery.check, delivery.nextAt);
  powerMonitor.on('resume', timer.recheck);
  return {
    recheck: timer.recheck,
    stop: () => {
      timer.stop();
      powerMonitor.off('resume', timer.recheck);
    },
  };
}
