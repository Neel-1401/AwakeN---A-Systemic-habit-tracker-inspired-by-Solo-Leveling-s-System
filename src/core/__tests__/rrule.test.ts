import { describe, expect, it } from 'vitest';
import { toDay } from '../dates';
import { expandEvent } from '../recurrence';
import { readRule } from '../rrule';

/** Every date of a 9:00–10:00 event starting on `first`, up to `until`. Local times. */
function dates(first: string, rule: string, until: string, from = first): string[] {
  const start = new Date(`${first}T09:00`);
  const event = { startAt: start.toISOString(), endAt: new Date(`${first}T10:00`).toISOString(), recurrenceRule: rule };
  return expandEvent(event, new Date(`${from}T00:00`), new Date(`${until}T23:59`)).map((o) => toDay(o.start));
}

describe('rules set in Google Calendar', () => {
  it('every N days, weeks, months and years', () => {
    expect(dates('2026-11-23', 'RRULE:FREQ=DAILY;INTERVAL=3', '2026-12-02')).toEqual([
      '2026-11-23', '2026-11-26', '2026-11-29', '2026-12-02',
    ]);
    expect(dates('2026-11-23', 'RRULE:FREQ=WEEKLY;INTERVAL=2', '2026-12-31')).toEqual([
      '2026-11-23', '2026-12-07', '2026-12-21',
    ]);
    expect(dates('2026-11-23', 'RRULE:FREQ=MONTHLY;INTERVAL=2', '2027-04-30')).toEqual([
      '2026-11-23', '2027-01-23', '2027-03-23',
    ]);
    expect(dates('2024-11-23', 'RRULE:FREQ=YEARLY;INTERVAL=2', '2029-01-01')).toEqual([
      '2024-11-23', '2026-11-23', '2028-11-23',
    ]);
  });

  it('chosen weekdays, also every other week (weeks start on WKST)', () => {
    expect(dates('2026-11-23', 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE', '2026-12-02')).toEqual([
      '2026-11-23', '2026-11-25', '2026-11-30', '2026-12-02',
    ]);
    // Tuesday 24 Nov and the Sunday after it are in the same Monday-first week, but not a Sunday-first one.
    expect(dates('2026-11-24', 'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,SU', '2026-12-13')).toEqual([
      '2026-11-24', '2026-11-29', '2026-12-08', '2026-12-13',
    ]);
    expect(dates('2026-11-24', 'RRULE:FREQ=WEEKLY;INTERVAL=2;WKST=SU;BYDAY=TU,SU', '2026-12-13')).toEqual([
      '2026-11-24', '2026-12-06', '2026-12-08',
    ]);
  });

  it('monthly by date skips months without that date', () => {
    expect(dates('2026-10-31', 'RRULE:FREQ=MONTHLY', '2027-03-31')).toEqual([
      '2026-10-31', '2026-12-31', '2027-01-31', '2027-03-31',
    ]);
    expect(dates('2026-11-15', 'RRULE:FREQ=MONTHLY;BYMONTHDAY=15', '2027-01-31')).toEqual([
      '2026-11-15', '2026-12-15', '2027-01-15',
    ]);
    expect(dates('2026-11-30', 'RRULE:FREQ=MONTHLY;BYMONTHDAY=-1', '2027-02-28')).toEqual([
      '2026-11-30', '2026-12-31', '2027-01-31', '2027-02-28',
    ]);
  });

  it('"2nd Tuesday" and "last Friday", in both ways of writing them', () => {
    const secondTuesday = ['2026-11-10', '2026-12-08', '2027-01-12'];
    expect(dates('2026-11-10', 'RRULE:FREQ=MONTHLY;BYDAY=2TU', '2027-01-31')).toEqual(secondTuesday);
    expect(dates('2026-11-10', 'RRULE:FREQ=MONTHLY;BYDAY=TU;BYSETPOS=2', '2027-01-31')).toEqual(secondTuesday);
    expect(dates('2026-11-27', 'RRULE:FREQ=MONTHLY;BYDAY=-1FR', '2027-01-31')).toEqual([
      '2026-11-27', '2026-12-25', '2027-01-29',
    ]);
  });

  it('yearly: 29 February only in leap years, and "4th Thursday of November"', () => {
    expect(dates('2024-02-29', 'RRULE:FREQ=YEARLY', '2032-12-31')).toEqual(['2024-02-29', '2028-02-29', '2032-02-29']);
    expect(dates('2026-11-26', 'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=4TH', '2027-12-31')).toEqual(['2026-11-26', '2027-11-25']);
  });

  it('end dates: the last day counts', () => {
    const days = ['2026-11-23', '2026-11-24', '2026-11-25'];
    expect(dates('2026-11-23', 'RRULE:FREQ=DAILY;UNTIL=20261125', '2026-12-31')).toEqual(days);
    const until = new Date('2026-11-25T09:00').toISOString().replace(/[-:]|\.\d+/g, '');
    expect(dates('2026-11-23', `RRULE:FREQ=DAILY;UNTIL=${until}`, '2026-12-31')).toEqual(days);
  });

  it('"ends after N times" counts from the first date, also when looking at a later range', () => {
    expect(dates('2026-11-23', 'RRULE:FREQ=WEEKLY;COUNT=3', '2027-12-31')).toEqual(['2026-11-23', '2026-11-30', '2026-12-07']);
    expect(dates('2026-11-23', 'RRULE:FREQ=WEEKLY;COUNT=3', '2027-12-31', '2026-12-01')).toEqual(['2026-12-07']);
  });

  it('dates Google removed are left out, but still count towards N times', () => {
    expect(dates('2026-11-23', 'RRULE:FREQ=DAILY;COUNT=4\nEXDATE;VALUE=DATE:20261124,20261125', '2026-12-31')).toEqual([
      '2026-11-23', '2026-11-26',
    ]);
    const nineAm = new Date('2026-11-23T09:00').toISOString().replace(/[-:]|\.\d+/g, '');
    expect(dates('2026-11-23', `RRULE:FREQ=DAILY;COUNT=2\nEXDATE:${nineAm}`, '2026-12-31')).toEqual(['2026-11-24']);
  });

  it('reads a removed date in its own time zone', () => {
    const rule = readRule('RRULE:FREQ=DAILY\nEXDATE;TZID=Asia/Kolkata:20261124T120000');
    // Noon in India is 06:30 UTC.
    expect([...rule!.removedDays]).toEqual([toDay(new Date('2026-11-24T06:30:00Z'))]);
  });

  it('starts near the range for old events', () => {
    expect(dates('1990-01-31', 'RRULE:FREQ=MONTHLY', '2027-01-31', '2026-12-01')).toEqual(['2026-12-31', '2027-01-31']);
  });

  it('a rule that never comes again doesn’t hang', () => {
    expect(dates('2026-01-01', 'RRULE:FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30', '2027-12-31')).toEqual(['2026-01-01']);
  });

  it('says it can’t read anything it wouldn’t get exactly right', () => {
    for (const rule of [
      null, '', 'nonsense', 'RRULE:FREQ=HOURLY', 'RRULE:FREQ=DAILY;BYHOUR=9', 'RRULE:FREQ=YEARLY;BYWEEKNO=20',
      'RRULE:FREQ=YEARLY;BYDAY=20MO', 'RRULE:FREQ=DAILY;INTERVAL=0', 'RRULE:FREQ=DAILY;COUNT=2;UNTIL=20261125',
      'RRULE:FREQ=MONTHLY;BYDAY=FR;BYMONTHDAY=13', 'RRULE:FREQ=DAILY\nRDATE;VALUE=DATE:20261224',
      'RRULE:FREQ=DAILY\nRRULE:FREQ=WEEKLY', 'EXDATE;VALUE=DATE:20261124', 'RRULE:FREQ=DAILY;UNTIL=soon',
      'RRULE:FREQ=DAILY\nEXDATE;TZID=Nowhere/Atall:20261124T120000',
    ]) {
      expect(readRule(rule), String(rule)).toBeNull();
    }
  });
});
