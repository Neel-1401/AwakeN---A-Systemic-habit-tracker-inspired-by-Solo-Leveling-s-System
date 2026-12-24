import type { Range, TrackedHabit } from '../../../core/progress';

/** "1 habit", "3 habits" */
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Change against the range before, in points of percent. */
export function trendText(percent: number, before: number | null, range: Range): string {
  if (before === null) return `No earlier ${range} to compare`;
  const change = percent - before;
  if (change === 0) return `Same as the ${range} before`;
  return `${change > 0 ? 'Up' : 'Down'} ${plural(Math.abs(change), 'point')} on the ${range} before`;
}

export function streakText({ habit, streaks }: TrackedHabit): string {
  const unit = { daily: 'day', weekdays: 'session', weekly: 'week' }[habit.frequency];
  return plural(streaks.current, unit);
}

/** A habit takes the colour of its part, so every page agrees with the hexagon. */
export const habitColor = (habit: { area: string | null }) =>
  habit.area ? `var(--area-${habit.area})` : 'var(--accent)';
