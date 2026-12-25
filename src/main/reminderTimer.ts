/** The clock can be changed (or go through DST) while a timer runs, so look again at least this often. */
export const LONGEST_WAIT_MS = 30 * 60_000;
/** After a failed check, try again this soon. */
const RETRY_MS = 30_000;

export interface ReminderTimer {
  /** Something reminders depend on changed (habits, ticks, settings), or the computer woke up. */
  recheck(): void;
  stop(): void;
}

/**
 * Runs `check` now, then sleeps until `nextAt` (the next reminder, or midnight) and runs it again.
 * There's only ever one timer. nextAt returns null when there's nothing to wait for; recheck()
 * then starts it again.
 */
export function startReminderTimer(check: () => void, nextAt: (now: Date) => Date | null): ReminderTimer {
  let timer: ReturnType<typeof setTimeout> | undefined;

  const run = () => {
    clearTimeout(timer);
    let wait: number | null;
    try {
      // Before the check, so a reminder that comes due in between isn't skipped over.
      const now = new Date();
      check();
      const next = nextAt(now);
      wait = next && Math.min(Math.max(next.getTime() - Date.now(), 0), LONGEST_WAIT_MS);
    } catch (error) {
      console.error('Reminder check failed:', error instanceof Error ? error.message : error);
      wait = RETRY_MS;
    }
    if (wait !== null) timer = setTimeout(run, wait);
  };

  run();
  return { recheck: run, stop: () => clearTimeout(timer) };
}
