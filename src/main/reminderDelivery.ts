import type Database from 'better-sqlite3';
import { keysForDay } from '../core/reminders';
import { toDay } from '../core/dates';
import { dueReminders, markReminderShown, nextReminderAt, unmarkReminderShown, type ReminderNotice } from './reminderCheck';

/** If Windows couldn't show a reminder, try again after this long. */
export const RETRY_AFTER_MS = 5 * 60_000;

export interface ShowResult {
  /** Windows confirmed it's on screen or in the notification centre. */
  shown(): void;
  failed(): void;
}

export interface ReminderDelivery {
  /** Sends whatever is due now. */
  check(): void;
  /** When check() is needed next: the next reminder, a retry, or midnight. null: nothing to wait for. */
  nextAt(now: Date): Date | null;
}

/**
 * Sends due reminders and saves each one as shown only when Windows confirms it. One that failed is
 * sent again after RETRY_AFTER_MS, for as long as it's still due (within the hour, not done).
 * `onRetry` is called when a failure arrives later, so the timer can be set for the retry.
 * There's no Electron in here, so it can be tested.
 */
export function createReminderDelivery(
  db: Database.Database,
  show: (notice: ReminderNotice, result: ShowResult) => void,
  onRetry: () => void,
): ReminderDelivery {
  /** Handed to Windows and not failed: never sent again, even if no answer comes or saving fails. */
  let sent = new Set<string>();
  /** Failed reminders, and when to try each again. */
  const retryAt = new Map<string, number>();
  let checking = false;

  function send(notice: ReminderNotice): void {
    const { key } = notice;
    const failed = () => {
      // Once per attempt, even if show() both reports the failure and throws.
      if (!sent.delete(key)) return;
      retryAt.set(key, Date.now() + RETRY_AFTER_MS);
      // Windows can still report a failure after accepting it.
      unmarkReminderShown(db, key);
      // During a check the timer is about to be set anyway.
      if (!checking) onRetry();
    };
    sent.add(key);
    try {
      show(notice, { shown: () => markReminderShown(db, key), failed });
    } catch (error) {
      console.warn('Notification failed:', error instanceof Error ? error.message : error);
      failed();
    }
  }

  return {
    check() {
      const now = new Date();
      sent = new Set(keysForDay([...sent], toDay(now)));
      for (const [key, time] of retryAt) if (time <= now.getTime()) retryAt.delete(key);
      checking = true;
      try {
        for (const notice of dueReminders(db, now)) {
          if (!sent.has(notice.key) && !retryAt.has(notice.key)) send(notice);
        }
      } finally {
        checking = false;
      }
    },
    nextAt(now) {
      const next = nextReminderAt(db, now);
      return next && new Date(Math.min(next.getTime(), ...retryAt.values()));
    },
  };
}
