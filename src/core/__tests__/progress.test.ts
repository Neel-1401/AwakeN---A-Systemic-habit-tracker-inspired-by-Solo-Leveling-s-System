import { describe, expect, it } from 'vitest';
import type { AreaId } from '../areas';
import { nextScheduledWeekday, progressFor, statsFor, trackHabits } from '../progress';
import type { Habit, HabitLog } from '../types';

// Wednesday 23 December 2026. Weeks start on Monday 21.
const TODAY = '2026-12-23';

function habit(id: string, area: AreaId | null, changes: Partial<Habit> = {}): Habit {
  return {
    id,
    name: id,
    area,
    frequency: 'daily',
    color: '#4F7A6B',
    reminderTime: null,
    startDate: '2026-12-01',
    archivedAt: null,
    createdAt: '',
    updatedAt: '',
    deletedAt: null,
    ...changes,
  };
}

const ticks = (habitId: string, ...days: number[]): HabitLog[] =>
  days.map((day) => {
    const date = `2026-12-${String(day).padStart(2, '0')}`;
    return { id: `${habitId}-${date}`, habitId, date, completedAt: '', createdAt: '', updatedAt: '', deletedAt: null };
  });

const week = (habits: Habit[], logs: HabitLog[]) =>
  progressFor(trackHabits(habits, logs, TODAY, 1), 'week', TODAY, 1);

describe('progressFor', () => {
  it('leaves today out until it is done', () => {
    const run = habit('run', 'gym');
    // The six days before today are the 17th to the 22nd.
    expect(week([run], ticks('run', 17, 18, 19)).total).toBe(50);
    expect(week([run], ticks('run', 17, 18, 19, 23)).total).toBe(57); // 4 of 7
  });

  it('compares with the seven days before, or null when nothing was due then', () => {
    const run = habit('run', 'gym');
    expect(week([run], ticks('run', 10, 11, 12, 13, 14, 15, 16)).totalBefore).toBe(100);
    expect(week([habit('run', 'gym', { startDate: '2026-12-20' })], []).totalBefore).toBeNull();
  });

  it('counts only scheduled days', () => {
    const gym = habit('gym', 'gym', { frequency: 'weekdays', weekdays: [1, 5] }); // the 18th and 21st
    expect(week([gym], ticks('gym', 18)).total).toBe(50);
  });

  it('counts a weekly habit once: last week until this week is done', () => {
    const review = habit('review', 'career', { frequency: 'weekly' });
    expect(week([review], ticks('review', 16)).total).toBe(100); // done last week, not yet this week
    expect(week([review], ticks('review', 22)).total).toBe(100); // done this week
    expect(week([review], ticks('review', 8)).total).toBe(0); // missed last week
  });

  it('counts days filled in from before the habit was added', () => {
    const fresh = habit('read', 'mind', { startDate: TODAY });
    expect(week([fresh], ticks('read', 21, 22)).total).toBe(100);
    expect(week([fresh], ticks('read', 19, 21)).total).toBe(50); // the 19th to 22nd
  });

  it('sorts habits into parts, with the unsorted ones only in the total', () => {
    const result = week([habit('run', 'gym'), habit('old', null)], ticks('run', 17, 18, 19, 20, 21, 22));
    expect(result.areas.map((area) => area.percent)).toEqual([100, 0, 0, 0, 0, 0]);
    expect(result.areas[0]).toMatchObject({ left: 1, week: [true, true, true, true, true, true, false] });
    expect(result.unsorted.map((item) => item.habit.id)).toEqual(['old']);
    expect(result.total).toBe(50);
  });

  it('ignores archived habits', () => {
    const archived = habit('old', 'gym', { archivedAt: '2026-12-20T10:00:00.000Z' });
    expect(week([archived], ticks('old', 17)).areas[0].items).toEqual([]);
  });

  it('is zero, not an error, with no habits', () => {
    expect(week([], [])).toMatchObject({ total: 0, totalBefore: null });
  });
});

describe('statsFor', () => {
  const items = trackHabits(
    [habit('run', 'gym'), habit('read', 'mind')],
    [...ticks('run', 1, 21, 22, 23), ...ticks('read', 22)],
    TODAY,
    1,
  );

  it('counts check-ins by day and by part', () => {
    const stats = statsFor(items, 'week', TODAY, 1);
    expect(stats.checkIns).toBe(4);
    expect(stats.bars.map((bar) => bar.count)).toEqual([0, 0, 0, 0, 1, 2, 1]);
    expect(stats.shares.slice(0, 2)).toEqual([{ id: 'gym', count: 3 }, { id: 'mind', count: 1 }]);
    expect(stats.habits.map(({ item }) => item.habit.id)).toEqual(['run', 'read']);
  });

  it('covers the calendar year so far', () => {
    const { year, bars } = statsFor(items, 'year', TODAY, 1);
    expect(year.days[0].day).toBe('2026-01-01');
    expect(year.days.at(-1)).toMatchObject({ day: TODAY, count: 1 });
    expect(year).toMatchObject({ total: 5, activeDays: 4 });
    expect(bars).toHaveLength(12);
    expect(bars[11]).toEqual({ key: '2026-12', count: 5 });
  });
});

describe('nextScheduledWeekday', () => {
  it('looks after today, and gives null when nothing is coming', () => {
    expect(nextScheduledWeekday(habit('a', null, { frequency: 'weekdays', weekdays: [3, 5] }), TODAY)).toBe(5);
    expect(nextScheduledWeekday(habit('a', null, { frequency: 'weekdays', weekdays: [] }), TODAY)).toBeNull();
  });
});
