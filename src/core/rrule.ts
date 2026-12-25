import { addDays, addMonths, addYears, differenceInCalendarDays, getDay, getDaysInMonth, isValid, parseISO, startOfMonth } from 'date-fns';
import { toDay } from './dates';

/**
 * Reads the repeat rules Google Calendar stores (RFC 5545 lines, one per line of text) and works
 * out their dates. Anything it can't honour exactly makes the whole rule unreadable (null), so the
 * app says so instead of showing wrong dates.
 */

const FREQUENCIES = ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'] as const;
const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const KNOWN_PARTS = new Set([
  'FREQ', 'INTERVAL', 'COUNT', 'UNTIL', 'BYDAY', 'BYMONTHDAY', 'BYMONTH', 'BYSETPOS', 'WKST',
]);

export interface RepeatRule {
  freq: (typeof FREQUENCIES)[number];
  interval: number;
  /** "Ends after N times", the first date included. */
  count: number | null;
  /** The end date: a day (all of it counts) or an exact moment. */
  until: { day: string } | { at: Date } | null;
  /** 0 = Sunday. nth: 2 = the 2nd one in the month, -1 = the last one, null = every one. */
  byDay: { weekday: number; nth: number | null }[];
  /** 1 to 31, or -1 for the last day of the month. */
  byMonthDay: number[];
  /** 1 to 12. */
  byMonth: number[];
  /** Picks from the month's matching days: 2 = the 2nd, -1 = the last. */
  bySetPos: number[];
  weekStart: number;
  /** Local days Google removed from the series. */
  removedDays: ReadonlySet<string>;
}

/** The moment a wall-clock time in a time zone happens. null for an unknown zone. */
function zonedTime(utcGuess: number, timeZone: string): Date | null {
  try {
    const format = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric',
    });
    const offsetAt = (at: number) => {
      const part = Object.fromEntries(format.formatToParts(at).map((p) => [p.type, Number(p.value)]));
      return Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute, part.second) - at;
    };
    // Twice, so a clock change close by is counted from the right side.
    return new Date(utcGuess - offsetAt(utcGuess - offsetAt(utcGuess)));
  } catch {
    return null;
  }
}

/** "20261124", "20261124T033000Z" or "20261124T090000" (local, or in timeZone). */
function parseStamp(text: string, timeZone?: string): { day: string } | { at: Date } | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(text);
  if (!m) return null;
  const day = `${m[1]}-${m[2]}-${m[3]}`;
  if (!isValid(parseISO(day))) return null;
  if (m[4] === undefined) return { day };
  const [y, mo, d, h, mi, s] = m.slice(1, 7).map(Number);
  const at = m[7]
    ? new Date(Date.UTC(y, mo - 1, d, h, mi, s))
    : timeZone
      ? zonedTime(Date.UTC(y, mo - 1, d, h, mi, s), timeZone)
      : new Date(y, mo - 1, d, h, mi, s);
  return at ? { at } : null;
}

/** Whole numbers from a comma list, all allowed by `ok`, or null. */
function numbers(text: string | undefined, ok: (n: number) => boolean): number[] | null {
  if (text === undefined) return [];
  const list = text.split(',').map((part) => (/^[+-]?\d+$/.test(part) ? Number(part) : Number.NaN));
  return list.every((n) => Number.isInteger(n) && ok(n)) ? list : null;
}

function parseRRule(text: string): Omit<RepeatRule, 'removedDays'> | null {
  const parts = new Map<string, string>();
  for (const part of text.split(';').filter(Boolean)) {
    const [name, value, extra] = part.split('=');
    if (!value || extra !== undefined || !KNOWN_PARTS.has(name) || parts.has(name)) return null;
    parts.set(name, value);
  }

  const freq = FREQUENCIES.find((f) => f === parts.get('FREQ'));
  const interval = numbers(parts.get('INTERVAL') ?? '1', (n) => n >= 1);
  const count = numbers(parts.get('COUNT'), (n) => n >= 1);
  const byMonthDay = numbers(parts.get('BYMONTHDAY'), (n) => n !== 0 && Math.abs(n) <= 31);
  const byMonth = numbers(parts.get('BYMONTH'), (n) => n >= 1 && n <= 12);
  const bySetPos = numbers(parts.get('BYSETPOS'), (n) => n !== 0);
  const weekStart = WEEKDAYS.indexOf(parts.get('WKST') ?? 'MO');
  if (!freq || interval?.length !== 1 || !count || count.length > 1) return null;
  if (!byMonthDay || !byMonth || !bySetPos || weekStart < 0) return null;

  const byDay: RepeatRule['byDay'] = [];
  for (const item of parts.get('BYDAY')?.split(',') ?? []) {
    const m = /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/.exec(item);
    if (!m) return null;
    const nth = m[1] === undefined ? null : Number(m[1]);
    if (nth !== null && (nth === 0 || Math.abs(nth) > 5)) return null;
    byDay.push({ weekday: WEEKDAYS.indexOf(m[2]), nth });
  }

  const until = parts.has('UNTIL') ? parseStamp(parts.get('UNTIL')!) : null;
  if (parts.has('UNTIL') && (!until || count.length > 0)) return null;

  // Combinations whose meaning isn't covered below.
  const monthly = freq === 'MONTHLY' || freq === 'YEARLY';
  if (!monthly && (byMonthDay.length > 0 || byMonth.length > 0 || bySetPos.length > 0)) return null;
  if (!monthly && byDay.some((d) => d.nth !== null)) return null;
  if (byDay.length > 0 && byMonthDay.length > 0) return null;
  if (bySetPos.length > 0 && byDay.length === 0 && byMonthDay.length === 0) return null;
  if (freq === 'MONTHLY' && byMonth.length > 0) return null;
  // "Every 20th Monday of the year" and similar; with several months, BYSETPOS counts over the year.
  if (freq === 'YEARLY' && byMonth.length === 0 && (byDay.length > 0 || byMonthDay.length > 0)) return null;
  if (freq === 'YEARLY' && byMonth.length > 1 && bySetPos.length > 0) return null;

  return { freq, interval: interval[0], count: count[0] ?? null, until, byDay, byMonthDay, byMonth, bySetPos, weekStart };
}

/** null: no rule, or one the app can't show. */
export function readRule(text: string | null | undefined): RepeatRule | null {
  const lines = (text ?? '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  let rule: Omit<RepeatRule, 'removedDays'> | null = null;
  const removedDays = new Set<string>();
  for (const line of lines) {
    const colon = line.indexOf(':');
    if (colon < 0) return null;
    const [name, ...params] = line.slice(0, colon).split(';');
    const value = line.slice(colon + 1);
    if (name.toUpperCase() === 'RRULE' && !rule) {
      rule = parseRRule(value.toUpperCase());
      if (!rule) return null;
    } else if (name.toUpperCase() === 'EXDATE') {
      const timeZone = params.find((p) => /^TZID=/i.test(p))?.slice(5);
      for (const item of value.split(',')) {
        const stamp = parseStamp(item.trim().toUpperCase(), timeZone);
        if (!stamp) return null;
        removedDays.add('day' in stamp ? stamp.day : toDay(stamp.at));
      }
    } else {
      // RDATE (extra dates), EXRULE, a second RRULE.
      return null;
    }
  }
  return rule && { ...rule, removedDays };
}

/** The rule's days in one month, in order. */
function daysInMonth(rule: RepeatRule, month: Date, baseDay: number): Date[] {
  const length = getDaysInMonth(month);
  const wanted = (date: Date): boolean => {
    const day = date.getDate();
    if (rule.byDay.length > 0) {
      const weekday = getDay(date);
      const fromStart = Math.ceil(day / 7);
      const fromEnd = -Math.ceil((length - day + 1) / 7);
      return rule.byDay.some((d) => d.weekday === weekday && (d.nth === null || d.nth === fromStart || d.nth === fromEnd));
    }
    if (rule.byMonthDay.length > 0) {
      return rule.byMonthDay.some((n) => n === day || n === day - length - 1);
    }
    // A month without that day (the 31st, 29 February) is skipped, as in Google.
    return day === baseDay;
  };
  const days = Array.from({ length }, (_, i) => addDays(month, i)).filter(wanted);
  if (rule.bySetPos.length === 0) return days;
  return days.filter((_, i) => rule.bySetPos.some((n) => n === i + 1 || n === i - days.length));
}

/** The rule's days (local midnights) in its nth period: a day, week, month or year. */
function daysInPeriod(rule: RepeatRule, base: Date, n: number): { start: Date; days: Date[] } {
  const step = n * rule.interval;
  switch (rule.freq) {
    case 'DAILY': {
      const day = addDays(base, step);
      const ok = rule.byDay.length === 0 || rule.byDay.some((d) => d.weekday === getDay(day));
      return { start: day, days: ok ? [day] : [] };
    }
    case 'WEEKLY': {
      const week = addDays(base, step * 7 - ((getDay(base) - rule.weekStart + 7) % 7));
      const weekdays = rule.byDay.length > 0 ? rule.byDay.map((d) => d.weekday) : [getDay(base)];
      return {
        start: week,
        days: Array.from({ length: 7 }, (_, i) => addDays(week, i)).filter((d) => weekdays.includes(getDay(d))),
      };
    }
    case 'MONTHLY': {
      const month = addMonths(startOfMonth(base), step);
      return { start: month, days: daysInMonth(rule, month, base.getDate()) };
    }
    case 'YEARLY': {
      const year = addYears(new Date(base.getFullYear(), 0, 1), step);
      const months = rule.byMonth.length > 0 ? [...new Set(rule.byMonth)].sort((a, b) => a - b) : [base.getMonth() + 1];
      return {
        start: year,
        days: months.flatMap((m) => daysInMonth(rule, new Date(year.getFullYear(), m - 1, 1), base.getDate())),
      };
    }
  }
}

/** A period that surely starts before `from`, so old events don't walk every date since they began. */
function firstPeriod(rule: RepeatRule, base: Date, from: Date): number {
  // "Ends after N times" has to be counted from the start.
  if (rule.count !== null) return 0;
  const longest = { DAILY: 1, WEEKLY: 7, MONTHLY: 31, YEARLY: 366 }[rule.freq] * rule.interval;
  return Math.max(0, Math.floor(differenceInCalendarDays(from, base) / longest) - 1);
}

/**
 * How many days after its first date an event repeats, for dates from `from` up to `before`, in
 * order. The event's own first date always counts as one (even if the rule wouldn't pick it).
 */
export function repeatOffsets(rule: RepeatRule, start: Date, from: Date, before: Date): number[] {
  const base = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  const until = rule.until;
  const offsets: number[] = [];
  let seen = 1;
  if (base >= from && !rule.removedDays.has(toDay(base))) offsets.push(0);

  for (let n = firstPeriod(rule, base, from); ; n += 1) {
    const period = daysInPeriod(rule, base, n);
    if (period.start >= before) return offsets;
    for (const day of period.days) {
      const offset = differenceInCalendarDays(day, base);
      if (offset <= 0) continue;
      if (until && ('day' in until ? toDay(day) > until.day : addDays(start, offset) > until.at)) return offsets;
      seen += 1;
      if (rule.count !== null && seen > rule.count) return offsets;
      if (day >= from && day < before && !rule.removedDays.has(toDay(day))) offsets.push(offset);
    }
  }
}
