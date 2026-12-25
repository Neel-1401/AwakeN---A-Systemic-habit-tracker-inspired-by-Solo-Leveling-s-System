import { useEffect, useMemo, useState } from 'react';
import type { Habit, HabitLog } from '../../../core/types';
import type { HabitInput } from '../../../shared/ipc';
import { errorMessage } from '../lib/format';
import { applyTicks, createTicker, type Ticks } from '../lib/ticks';

/** Streaks need every completion ever made. */
const EARLIEST_DAY = '1970-01-01';

export interface HabitsData {
  /** null until the first load finishes. Archived habits are included. */
  habits: Habit[] | null;
  /** Every completion up to today, or null until the first load finishes. */
  logs: HabitLog[] | null;
  /** Why the last load failed, or null. */
  loadError: string | null;
  reload(): void;
  create(input: HabitInput): Promise<void>;
  update(id: string, input: HabitInput): Promise<void>;
  archive(id: string): Promise<void>;
  restore(id: string): Promise<void>;
  remove(id: string): Promise<void>;
  /** Shows at once, then saves. If saving fails the tick is undone and this rejects. */
  toggle(habitId: string, day: string): Promise<void>;
}

/**
 * The habits and their logs, plus every action that changes them. Actions reject with main's
 * error message so the caller can show it.
 */
export function useHabits(today: string): HabitsData {
  const [habits, setHabits] = useState<Habit[] | null>(null);
  const [loadedLogs, setLoadedLogs] = useState<HabitLog[] | null>(null);
  const [ticks, setTicks] = useState<Ticks>(() => new Map());
  const [ticker] = useState(() => createTicker(window.api.habits.toggleLog, setTicks));
  // Goes up after every change to a habit, which loads them again. Ticks don't need that.
  const [version, setVersion] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    // If a newer load starts before this one finishes, ignore this one's result.
    let current = true;
    const { habits: api } = window.api;
    Promise.all([api.list(), api.getLogs(EARLIEST_DAY, today)]).then(
      ([list, allLogs]) => {
        if (!current) return;
        setHabits(list);
        setLoadedLogs(allLogs);
        setLoadError(null);
      },
      (error) => current && setLoadError(errorMessage(error)),
    );
    return () => {
      current = false;
    };
  }, [version, today]);

  const logs = useMemo(() => loadedLogs && applyTicks(loadedLogs, ticks), [loadedLogs, ticks]);

  const after =
    <A extends unknown[]>(action: (...args: A) => Promise<unknown>) =>
    async (...args: A) => {
      await action(...args);
      setVersion((v) => v + 1);
    };

  return {
    habits,
    logs,
    loadError,
    reload: () => setVersion((v) => v + 1),
    create: after(window.api.habits.create),
    update: after(window.api.habits.update),
    archive: after(window.api.habits.archive),
    restore: after(window.api.habits.restore),
    remove: after(window.api.habits.delete),
    toggle: (habitId, day) =>
      ticker(habitId, day, logs?.some((log) => log.habitId === habitId && log.date === day) ?? false),
  };
}
