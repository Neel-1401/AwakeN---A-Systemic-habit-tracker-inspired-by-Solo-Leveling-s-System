import type { HabitLog } from '../../../core/types';

/** Ticks made in this window, by tickKey: done or not. They win over the loaded logs. */
export type Ticks = ReadonlyMap<string, boolean>;

export const tickKey = (habitId: string, day: string) => `${habitId}|${day}`;

/** The loaded logs with the ticks from this window put in (or taken out). */
export function applyTicks(logs: HabitLog[], ticks: Ticks): HabitLog[] {
  if (ticks.size === 0) return logs;
  const missing = new Set([...ticks.keys()].filter((key) => ticks.get(key)));
  const kept = logs.filter((log) => {
    const key = tickKey(log.habitId, log.date);
    missing.delete(key);
    return ticks.get(key) !== false;
  });
  const now = new Date().toISOString();
  for (const key of missing) {
    const [habitId, date] = key.split('|');
    kept.push({ id: key, habitId, date, completedAt: now, createdAt: now, updatedAt: now, deletedAt: null });
  }
  return kept;
}

/**
 * Ticks habits on screen at once, then saves. If saving fails, the day goes back to what the
 * database has and the error is passed on. With quick clicks on one day, only the last answer
 * counts, so the tick doesn't flicker.
 */
export function createTicker(
  save: (habitId: string, day: string) => Promise<Pick<HabitLog, 'deletedAt'>>,
  show: (ticks: Ticks) => void,
) {
  const shown = new Map<string, boolean>();
  /** What the database is known to have. */
  const saved = new Map<string, boolean>();
  const latest = new Map<string, number>();
  let clicks = 0;

  return async function toggle(habitId: string, day: string, loadedDone: boolean): Promise<void> {
    const key = tickKey(habitId, day);
    const click = ++clicks;
    latest.set(key, click);
    const wasDone = shown.get(key) ?? loadedDone;
    if (!saved.has(key)) saved.set(key, wasDone);
    shown.set(key, !wasDone);
    show(new Map(shown));
    try {
      const log = await save(habitId, day);
      saved.set(key, log.deletedAt === null);
    } finally {
      if (latest.get(key) === click && shown.get(key) !== saved.get(key)) {
        shown.set(key, saved.get(key)!);
        show(new Map(shown));
      }
    }
  };
}
