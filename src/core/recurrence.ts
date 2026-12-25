import { addDays, differenceInCalendarDays, isValid, parseISO } from 'date-fns';
import { readRule, repeatOffsets } from './rrule';
import type { CalendarEvent } from './types';

export type RepeatKind = 'daily' | 'weekly' | 'weekdays';

/** Stored in recurrenceRule. These are RFC 5545 strings so they can go to Google unchanged. */
export const RECURRENCE_RULES: Record<RepeatKind, string> = {
  daily: 'RRULE:FREQ=DAILY',
  weekly: 'RRULE:FREQ=WEEKLY',
  weekdays: 'RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR',
};

export type RecurringEvent = Pick<CalendarEvent, 'startAt' | 'endAt' | 'recurrenceRule'>;

export interface Occurrence<T extends RecurringEvent> {
  event: T;
  start: Date;
  end: Date;
}

/** Returns the repeat kind, or null when there is no rule or the rule isn't one the app can edit. */
export function parseRecurrenceRule(rule: string | null | undefined): RepeatKind | null {
  const normalized = rule?.trim().toUpperCase();
  const kinds = Object.keys(RECURRENCE_RULES) as RepeatKind[];
  return kinds.find((kind) => RECURRENCE_RULES[kind] === normalized) ?? null;
}

/**
 * What the event dialog offers: one of our kinds, or 'custom' for any other rule (for example a
 * monthly event from Google). A custom rule can't be edited in the app, only kept or removed.
 */
export type RepeatChoice = RepeatKind | 'custom';

/** The dialog's choice for a stored rule: null when there's no rule. */
export function repeatChoice(rule: string | null | undefined): RepeatChoice | null {
  if (!rule?.trim()) return null;
  return parseRecurrenceRule(rule) ?? 'custom';
}

/**
 * True when the app knows every date of the rule. False without a rule, and for a rule it can't
 * read: then only the first date is shown.
 */
export function isRepeating(rule: string | null | undefined): boolean {
  return readRule(rule) !== null;
}

function overlapsRange(start: Date, end: Date, rangeStart: Date, rangeEnd: Date): boolean {
  // A zero-length item, such as a task, counts as being at its start time.
  return start < rangeEnd && (end > rangeStart || start >= rangeStart);
}

/**
 * The occurrences overlapping [rangeStart, rangeEnd), in order. Each one keeps the local clock
 * times of the original, including across daylight saving changes. The event's own start is
 * always an occurrence, unless Google removed that date. A rule the app can't read is treated as
 * not repeating; use isRepeating to detect that case.
 */
export function expandEvent<T extends RecurringEvent>(
  event: T,
  rangeStart: Date,
  rangeEnd: Date,
): Occurrence<T>[] {
  const baseStart = parseISO(event.startAt);
  const baseEnd = parseISO(event.endAt);
  if (![baseStart, baseEnd, rangeStart, rangeEnd].every(isValid)) return [];

  const rule = readRule(event.recurrenceRule);
  const spanDays = Math.max(0, differenceInCalendarDays(baseEnd, baseStart));
  const offsets = rule ? repeatOffsets(rule, baseStart, addDays(rangeStart, -spanDays - 1), rangeEnd) : [0];
  return offsets
    .map((offset) => ({ event, start: addDays(baseStart, offset), end: addDays(baseEnd, offset) }))
    .filter(({ start, end }) => overlapsRange(start, end, rangeStart, rangeEnd));
}
