import { addDays, getDay } from 'date-fns';
import { AREA_IDS, type AreaId } from './areas';
import { parseDay, toDay, type WeekStartsOn } from './dates';
import { completedDays, isHabitDue, isHabitScheduled, weekKey, type HabitSchedule } from './habits';
import { groupLogsByHabit } from './history';
import { calculateStreaks, type Streaks } from './streaks';
import type { Habit, HabitLog } from './types';

/** The figures behind the Core and Stats pages. Everything is derived from the habit logs. */

export type Range = 'week' | 'month' | 'year';
export const RANGE_DAYS: Record<Range, number> = { week: 7, month: 30, year: 365 };

/** One active habit with its logs already sorted out. */
export interface TrackedHabit {
  habit: Habit;
  /**
   * When it was asked for. Like streaks, this starts at the earliest completion, so days filled in
   * from before the habit was added count too.
   */
  schedule: HabitSchedule;
  logs: readonly HabitLog[];
  done: ReadonlySet<string>;
  streaks: Streaks;
  /** On today's list (a weekly habit stops being due once it's done this week). */
  due: boolean;
  doneToday: boolean;
}

export function trackHabits(
  habits: readonly Habit[],
  logs: readonly HabitLog[],
  today: string,
  weekStartsOn: WeekStartsOn,
): TrackedHabit[] {
  const byHabit = groupLogsByHabit(logs);
  return habits
    .filter((habit) => !habit.archivedAt)
    .map((habit) => {
      const own = byHabit.get(habit.id) ?? [];
      const done = completedDays(own);
      return {
        habit,
        schedule: { ...habit, startDate: [habit.startDate, ...done].sort()[0] },
        logs: own,
        done,
        streaks: calculateStreaks(habit, own, today, weekStartsOn),
        due: isHabitDue(habit, today, own, weekStartsOn),
        doneToday: done.has(today),
      };
    });
}

export const shiftDay = (day: string, by: number): string => toDay(addDays(parseDay(day), by));

/** `count` days ending `back` days before today, oldest first. */
export function daysUpTo(today: string, count: number, back = 0): string[] {
  const end = parseDay(today);
  return Array.from({ length: count }, (_, i) => toDay(addDays(end, i - count + 1 - back)));
}

interface Tally {
  due: number;
  done: number;
}

/**
 * How often one habit was due and done over `days` (oldest first). Today counts only once it's
 * done, so an unfinished day never drags the figure down. A weekly habit counts whole weeks, and
 * this week only once it's done; until then a one-week range looks at last week.
 */
function tallyHabit(item: TrackedHabit, days: readonly string[], today: string, weekStartsOn: WeekStartsOn): Tally {
  const { schedule, done } = item;
  if (schedule.frequency !== 'weekly') {
    const counted = days.filter((day) => isHabitScheduled(schedule, day) && (day < today || done.has(day)));
    return { due: counted.length, done: counted.filter((day) => done.has(day)).length };
  }

  const week = (day: string) => weekKey(day, weekStartsOn);
  const doneWeeks = new Set([...done].map(week));
  const thisWeek = week(today);
  const firstWeek = week(schedule.startDate);
  // Look at one day a week, counting back from the end of the range.
  let weeks = days.filter((_, i) => (days.length - 1 - i) % 7 === 0).map(week);
  if (days.length <= 7 && !doneWeeks.has(thisWeek)) weeks = weeks.map((key) => shiftDay(key, -7));
  const counted = weeks.filter((key) => key >= firstWeek && (key !== thisWeek || doneWeeks.has(key)));
  return { due: counted.length, done: counted.filter((key) => doneWeeks.has(key)).length };
}

function rate(items: readonly TrackedHabit[], days: readonly string[], today: string, weekStartsOn: WeekStartsOn) {
  const total = items.reduce<Tally>(
    (sum, item) => {
      const own = tallyHabit(item, days, today, weekStartsOn);
      return { due: sum.due + own.due, done: sum.done + own.done };
    },
    { due: 0, done: 0 },
  );
  return total.due ? Math.round((total.done / total.due) * 100) : null;
}

/** Completions on these days, whatever the schedule said. */
export const countCheckIns = (items: readonly TrackedHabit[], days: readonly string[]): number =>
  items.reduce((sum, item) => sum + days.filter((day) => item.done.has(day)).length, 0);

export interface AreaProgress {
  id: AreaId;
  items: TrackedHabit[];
  /** 0 to 100 over the range. */
  percent: number;
  /** The same for the range before, or null when nothing was due then. */
  before: number | null;
  /** Still to do today. */
  left: number;
  /** Each of the last 7 days: was anything in this part done? */
  week: boolean[];
}

export interface Progress {
  total: number;
  totalBefore: number | null;
  areas: AreaProgress[];
  /** Active habits that aren't in a part yet. They count towards the total only. */
  unsorted: TrackedHabit[];
}

export function progressFor(
  items: readonly TrackedHabit[],
  range: Range,
  today: string,
  weekStartsOn: WeekStartsOn,
): Progress {
  const length = RANGE_DAYS[range];
  const now = daysUpTo(today, length);
  const before = daysUpTo(today, length, length);
  const lastWeek = daysUpTo(today, 7);
  return {
    total: rate(items, now, today, weekStartsOn) ?? 0,
    totalBefore: rate(items, before, today, weekStartsOn),
    unsorted: items.filter((item) => !item.habit.area),
    areas: AREA_IDS.map((id) => {
      const own = items.filter((item) => item.habit.area === id);
      return {
        id,
        items: own,
        percent: rate(own, now, today, weekStartsOn) ?? 0,
        before: rate(own, before, today, weekStartsOn),
        left: own.filter((item) => item.due && !item.doneToday).length,
        week: lastWeek.map((day) => own.some((item) => item.done.has(day))),
      };
    }),
  };
}

/** Percent of what was scheduled on these days that got done. Weekly habits have no fixed day. */
export function dayRate(items: readonly TrackedHabit[], days: readonly string[], today: string): number | null {
  let due = 0;
  let done = 0;
  for (const { schedule, done: ticks } of items) {
    if (schedule.frequency === 'weekly') continue;
    for (const day of days) {
      if (day > today || !isHabitScheduled(schedule, day)) continue;
      const ticked = ticks.has(day);
      if (!ticked && day === today) continue;
      due += 1;
      if (ticked) done += 1;
    }
  }
  return due ? Math.round((done / due) * 100) : null;
}

export interface YearDay {
  day: string;
  count: number;
  /** 0: nothing done. 1 to 4: up to all of what was scheduled. */
  level: 0 | 1 | 2 | 3 | 4;
}

export interface Stats {
  checkIns: number;
  checkInsBefore: number;
  /** Bars: one a day, or one a month for the year. `key` is a day, or 'YYYY-MM'. */
  bars: { key: string; count: number }[];
  /** The completion line. Points with nothing scheduled are left out. */
  trend: { key: string; percent: number }[];
  shares: { id: AreaId; count: number }[];
  habits: { item: TrackedHabit; percent: number }[];
  /** Monday first, over the last 90 days. weekday: 0 = Sunday. */
  weekdays: { weekday: number; percent: number }[];
  year: { days: YearDay[]; total: number; activeDays: number; perfectDays: number; months: number[] };
}

export function statsFor(
  items: readonly TrackedHabit[],
  range: Range,
  today: string,
  weekStartsOn: WeekStartsOn,
): Stats {
  const length = RANGE_DAYS[range];
  const days = daysUpTo(today, length);
  const yearNumber = today.slice(0, 4);
  const thisYear = daysUpTo(today, 366).filter((day) => day.startsWith(yearNumber));
  const inMonth = (month: number) =>
    thisYear.filter((day) => Number(day.slice(5, 7)) === month + 1);

  const yearDays = thisYear.map((day): YearDay => {
    const count = countCheckIns(items, [day]);
    const percent = dayRate(items, [day], today);
    const level = count === 0 ? 0 : percent === null ? 1 : Math.max(1, Math.min(4, Math.ceil(percent / 25)));
    return { day, count, level: level as YearDay['level'] };
  });
  const months = Array.from({ length: 12 }, (_, m) => countCheckIns(items, inMonth(m)));
  const monthKeys = Array.from({ length: 12 }, (_, m) => `${yearNumber}-${String(m + 1).padStart(2, '0')}`);
  const lastNinety = daysUpTo(today, 90);

  const trend =
    range === 'year'
      ? monthKeys.map((key, m) => ({ key, percent: dayRate(items, inMonth(m), today) }))
      : days.map((day) => ({ key: day, percent: dayRate(items, [day], today) }));

  return {
    checkIns: countCheckIns(items, days),
    checkInsBefore: countCheckIns(items, daysUpTo(today, length, length)),
    bars:
      range === 'year'
        ? monthKeys.map((key, m) => ({ key, count: months[m] }))
        : days.map((day) => ({ key: day, count: countCheckIns(items, [day]) })),
    trend: trend.filter((point): point is { key: string; percent: number } => point.percent !== null),
    shares: AREA_IDS.map((id) => ({
      id,
      count: countCheckIns(items.filter((item) => item.habit.area === id), days),
    })),
    habits: items
      .map((item) => ({ item, percent: rate([item], days, today, weekStartsOn) ?? 0 }))
      .sort((a, b) => b.percent - a.percent),
    weekdays: [1, 2, 3, 4, 5, 6, 0].map((weekday) => ({
      weekday,
      percent: dayRate(items, lastNinety.filter((day) => getDay(parseDay(day)) === weekday), today) ?? 0,
    })),
    year: {
      days: yearDays,
      total: yearDays.reduce((sum, { count }) => sum + count, 0),
      activeDays: yearDays.filter(({ count }) => count > 0).length,
      perfectDays: yearDays.filter(({ day }) => dayRate(items, [day], today) === 100).length,
      months,
    },
  };
}

/** The next scheduled weekday after today, 0 = Sunday, or null if there isn't one this week. */
export function nextScheduledWeekday(habit: Habit, today: string): number | null {
  for (let ahead = 1; ahead <= 7; ahead++) {
    const day = shiftDay(today, ahead);
    if (isHabitScheduled(habit, day)) return getDay(parseDay(day));
  }
  return null;
}
