import { addDays, differenceInCalendarDays, differenceInMinutes, endOfMonth, parseISO, startOfWeek } from 'date-fns';
import { parseDay, toDay, type WeekStartsOn } from './dates';
import { expandEvent, type RecurringEvent } from './recurrence';

/**
 * How events are stored:
 * - Timed events: startAt / endAt are UTC ISO strings ("2026-11-09T03:30:00.000Z") and are shown
 *   in local time.
 * - All-day events: startAt / endAt are day keys ("2026-11-09"), with endAt EXCLUSIVE, the way
 *   Google Calendar does it. A one-day event on the 9th is 2026-11-09 → 2026-11-10. Day keys have
 *   no time zone, so an all-day event never slides to the neighbouring day.
 */
export type CalendarItem = RecurringEvent & { allDay: boolean };

export interface EventOccurrence<T extends CalendarItem> {
  event: T;
  /** The local day this occurrence starts on. Used as the key for per-day task completion. */
  day: string;
  /** Timed: UTC ISO string. All-day: day key. */
  startAt: string;
  /** Timed: UTC ISO string. All-day: day key, exclusive. */
  endAt: string;
  start: Date;
  end: Date;
}

/**
 * Every occurrence of an event that overlaps the local days fromDay..lastDay (inclusive), in order.
 * Repeating events follow the rules in recurrence.ts: local clock times are kept, and the
 * event's own first date is always an occurrence.
 */
export function occurrencesInRange<T extends CalendarItem>(
  event: T,
  fromDay: string,
  lastDay: string,
): EventOccurrence<T>[] {
  const rangeStart = parseDay(fromDay);
  const rangeEnd = addDays(parseDay(lastDay), 1);
  return expandEvent(event, rangeStart, rangeEnd).map(({ start, end }) => ({
    event,
    day: toDay(start),
    startAt: event.allDay ? toDay(start) : start.toISOString(),
    endAt: event.allDay ? toDay(end) : end.toISOString(),
    start,
    end,
  }));
}

/** True when an occurrence of the event starts on `day`. Used to check task-completion days. */
export function occursOn(event: CalendarItem, day: string): boolean {
  return occurrencesInRange(event, day, day).some((occurrence) => occurrence.day === day);
}

/** The local day a stored start (UTC ISO or day key) falls on. */
export const dayOf = (startAt: string): string => toDay(parseISO(startAt));

/** Start and end, as stored, of the series' day that was meant to start at originalStart. */
export function seriesDaySpan(series: CalendarItem, originalStart: string): { startAt: string; endAt: string } {
  if (series.allDay) {
    const days = differenceInCalendarDays(parseISO(series.endAt), parseISO(series.startAt));
    const start = parseDay(dayOf(originalStart));
    return { startAt: toDay(start), endAt: toDay(addDays(start, days)) };
  }
  const start = parseISO(originalStart);
  const length = parseISO(series.endAt).getTime() - parseISO(series.startAt).getTime();
  return { startAt: start.toISOString(), endAt: new Date(start.getTime() + length).toISOString() };
}

export interface LayoutInput {
  id: string;
  start: Date;
  end: Date;
}

export interface LaidOut {
  id: string;
  /** Minutes from the start of the day, clipped to the day. */
  top: number;
  bottom: number;
  /** Which side-by-side column this event sits in, and how many columns its group has. */
  column: number;
  columns: number;
}

const MINUTES_PER_DAY = 24 * 60;

/**
 * Places a day's timed events in a time grid. Events that overlap share the width: each gets a
 * column index and the number of columns in its overlapping group. Events crossing midnight are
 * clipped to this day. Very short events (tasks with no duration) are treated as at least
 * `minMinutes` long so they stay visible and don't sit on top of each other.
 */
export function layoutDay(items: readonly LayoutInput[], day: string, minMinutes = 30): LaidOut[] {
  const dayStart = parseDay(day);
  const placed = items
    .map((item) => ({
      id: item.id,
      startMin: differenceInMinutes(item.start, dayStart),
      endMin: differenceInMinutes(item.end, dayStart),
    }))
    // Keep events that touch this day: they start before midnight tonight and end after
    // midnight this morning (a zero-length task at exactly 00:00 counts too).
    .filter(({ startMin, endMin }) => startMin < MINUTES_PER_DAY && (endMin > 0 || startMin === 0))
    .map(({ id, startMin, endMin }) => {
      const top = Math.max(0, startMin);
      const bottom = Math.min(MINUTES_PER_DAY, Math.max(endMin, top + minMinutes));
      return { id, top, bottom, column: 0, columns: 1 };
    })
    // Earlier first; for equal starts, the longer event takes the left column.
    .sort((a, b) => a.top - b.top || b.bottom - a.bottom || a.id.localeCompare(b.id));

  // Walk through the day in groups of events that overlap each other (directly or via a chain).
  let group: typeof placed = [];
  let columnEnds: number[] = [];
  let groupEnd = -1;
  const closeGroup = () => {
    for (const item of group) item.columns = columnEnds.length;
    group = [];
    columnEnds = [];
  };

  for (const item of placed) {
    if (item.top >= groupEnd) closeGroup();
    // Use the first column that's free by the time this event starts.
    let column = columnEnds.findIndex((end) => end <= item.top);
    if (column === -1) column = columnEnds.length;
    columnEnds[column] = item.bottom;
    item.column = column;
    group.push(item);
    groupEnd = Math.max(groupEnd, item.bottom);
  }
  closeGroup();

  return placed.map(({ id, top, bottom, column, columns }) => ({ id, top, bottom, column, columns }));
}

/**
 * The month as rows of 7 day keys, starting on `weekStartsOn`. Rows begin in the week of the 1st
 * and end in the week of the last day, so there are 4 to 6 of them; days from the neighbouring
 * months fill the edges. `month` is 1–12.
 */
export function monthWeeks(year: number, month: number, weekStartsOn: WeekStartsOn): string[][] {
  const first = new Date(year, month - 1, 1);
  const last = endOfMonth(first);
  const weeks: string[][] = [];
  for (let start = startOfWeek(first, { weekStartsOn }); start <= last; start = addDays(start, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, i) => toDay(addDays(start, i))));
  }
  return weeks;
}

/** Where an item sits in time, in the stored format (see the top of this file). */
export interface ItemSpan {
  allDay: boolean;
  startAt: string;
  endAt: string;
}

/** The first and last local day an item shows on. */
function spanDays({ allDay, startAt, endAt }: ItemSpan): [string, string] {
  if (allDay) return [startAt, toDay(addDays(parseDay(endAt), -1))];
  const start = parseISO(startAt);
  const end = parseISO(endAt);
  // An item ending exactly at midnight doesn't show on the next day; a zero-length one shows on its start day.
  const lastMoment = end > start ? new Date(end.getTime() - 1) : start;
  return [toDay(start), toDay(lastMoment)];
}

/**
 * Puts each item on every one of `days` it covers: all-day items on each day of their span,
 * timed ones on each day they touch. Within a day, all-day items come first; otherwise the input
 * order is kept (listInRange already sorts by start).
 */
export function groupByDay<T>(items: readonly T[], days: readonly string[], span: (item: T) => ItemSpan): Map<string, T[]> {
  const byDay = new Map(days.map((day) => [day, [] as T[]]));
  const placed = items.map((item) => ({ item, allDay: span(item).allDay, range: spanDays(span(item)) }));
  for (const day of days) {
    const here = placed.filter(({ range: [first, last] }) => first <= day && day <= last);
    byDay.set(day, [...here.filter((p) => p.allDay), ...here.filter((p) => !p.allDay)].map((p) => p.item));
  }
  return byDay;
}
