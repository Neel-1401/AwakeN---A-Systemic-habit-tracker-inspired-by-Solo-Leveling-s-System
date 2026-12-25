import { describe, expect, it } from 'vitest';
import {
  fromGoogle,
  googleIdFor,
  instanceIdFor,
  isImportable,
  localIdFor,
  originalStartOf,
  toGoogleDayPatch,
  toGoogleInsert,
  toGooglePatch,
  toReminders,
  type GoogleEventResource,
  type MappableEvent,
} from '../eventMapping';

const ID = '3f2b8c1e-9a4d-4e7f-8b21-0c6d5e4f3a29';

const lecture: MappableEvent = {
  id: ID,
  title: 'Algorithms lecture',
  description: 'Room 204',
  kind: 'event',
  allDay: false,
  // 9:00–10:00 in India (UTC+5:30).
  startAt: '2026-11-23T03:30:00.000Z',
  endAt: '2026-11-23T04:30:00.000Z',
  recurrenceRule: null,
  reminderMinutes: [10],
};

describe('Google event mapping', () => {
  it('timed event: UTC date-times plus Asia/Kolkata, our own ID, popup reminders', () => {
    expect(toGoogleInsert(lecture)).toEqual({
      id: '3f2b8c1e9a4d4e7f8b210c6d5e4f3a29',
      summary: 'Algorithms lecture',
      description: 'Room 204',
      start: { dateTime: '2026-11-23T03:30:00.000Z', timeZone: 'Asia/Kolkata' },
      end: { dateTime: '2026-11-23T04:30:00.000Z', timeZone: 'Asia/Kolkata' },
      reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 10 }] },
    });
  });

  it('turns any stored ISO time into UTC', () => {
    const body = toGoogleInsert({ ...lecture, startAt: '2026-11-23T09:00:00+05:30' });
    expect(body.start).toEqual({ dateTime: '2026-11-23T03:30:00.000Z', timeZone: 'Asia/Kolkata' });
  });

  it('the Google ID uses only base32hex characters (0-9, a-v)', () => {
    expect(googleIdFor(ID)).toMatch(/^[0-9a-v]{5,1024}$/);
    expect(googleIdFor(ID.toUpperCase())).toBe(googleIdFor(ID));
  });

  it('all-day event: day keys with the exclusive end exactly as stored', () => {
    const body = toGoogleInsert({ ...lecture, allDay: true, startAt: '2026-11-23', endAt: '2026-11-25' });
    expect(body.start).toEqual({ date: '2026-11-23' });
    expect(body.end).toEqual({ date: '2026-11-25' });
  });

  it('repeat: the stored RRULE as the recurrence', () => {
    const body = toGoogleInsert({ ...lecture, recurrenceRule: 'RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR' });
    expect(body.recurrence).toEqual(['RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR']);
    expect(toGoogleInsert(lecture)).not.toHaveProperty('recurrence');
  });

  it('custom rule from Google goes back unchanged, one line per recurrence entry', () => {
    const custom = 'RRULE:FREQ=MONTHLY;BYDAY=2TU;UNTIL=20270601T000000Z';
    expect(toGoogleInsert({ ...lecture, recurrenceRule: custom }).recurrence).toEqual([custom]);
    expect(
      toGoogleInsert({ ...lecture, recurrenceRule: 'RRULE:FREQ=DAILY\nEXDATE;VALUE=DATE:20261125' }).recurrence,
    ).toEqual(['RRULE:FREQ=DAILY', 'EXDATE;VALUE=DATE:20261125']);
  });

  it('reminders: our own as popups, nearest first, at most 5', () => {
    expect(toReminders([])).toEqual({ useDefault: false, overrides: [] });
    expect(toReminders([1440, 0, 10, 10, 30, 60, 120]).overrides?.map((o) => o.minutes)).toEqual([0, 10, 30, 60, 120]);
    expect(toReminders([30]).overrides).toEqual([{ method: 'popup', minutes: 30 }]);
  });

  it('reminders: null (came from Google with its defaults) keeps Google’s defaults', () => {
    expect(toReminders(null)).toEqual({ useDefault: true });
    expect(toGooglePatch({ ...lecture, reminderMinutes: null }).reminders).toEqual({ useDefault: true });
  });

  it('patch: status confirmed, so Retry can bring back an event deleted in Google', () => {
    expect(toGooglePatch(lecture).status).toBe('confirmed');
    expect(toGoogleInsert(lecture)).not.toHaveProperty('status');
  });

  it('task: a normal Google event tagged awakenKind = task', () => {
    const body = toGoogleInsert({ ...lecture, kind: 'task', title: 'Lab report', description: null });
    expect(body.extendedProperties).toEqual({ private: { awakenKind: 'task' } });
    expect(body).not.toHaveProperty('description');
    expect(toGoogleInsert(lecture)).not.toHaveProperty('extendedProperties');
  });

  it('patch: no ID, and clears what the event no longer has', () => {
    const patch = toGooglePatch({ ...lecture, description: null });
    expect(patch).not.toHaveProperty('id');
    expect(patch).toMatchObject({
      description: null,
      recurrence: null,
      start: { date: null, dateTime: '2026-11-23T03:30:00.000Z', timeZone: 'Asia/Kolkata' },
      // Never null: Google answers 400 "Required" to a null tag.
      extendedProperties: { private: { awakenKind: 'event' } },
    });
  });

  it('patch: switching to all-day removes the date-time and time zone', () => {
    const patch = toGooglePatch({ ...lecture, allDay: true, startAt: '2026-11-23', endAt: '2026-11-24', kind: 'task' });
    expect(patch.start).toEqual({ date: '2026-11-23', dateTime: null, timeZone: null });
    expect(patch.end).toEqual({ date: '2026-11-24', dateTime: null, timeZone: null });
    expect(patch.extendedProperties).toEqual({ private: { awakenKind: 'task' } });
  });
});

/**
 * What Google would send back for an event we inserted: the same fields, plus what Google adds
 * (etag, organizer = me). Private extended properties come back without the nulls.
 */
function asGoogleWould(event: MappableEvent, extra: Partial<GoogleEventResource> = {}): GoogleEventResource {
  const body = toGoogleInsert(event);
  return {
    id: body.id!,
    etag: '"e1"',
    status: 'confirmed',
    updated: '2026-11-22T10:00:00.000Z',
    summary: body.summary,
    description: body.description ?? undefined,
    start: body.start,
    end: body.end,
    recurrence: body.recurrence ?? undefined,
    reminders: body.reminders,
    extendedProperties: body.extendedProperties as GoogleEventResource['extendedProperties'],
    organizer: { email: 'me@example.com', self: true },
    eventType: 'default',
    ...extra,
  };
}

/** Out to Google and back must give the same event (without its local ID). */
function roundTrip(event: MappableEvent) {
  const { id: _id, ...rest } = event;
  expect(fromGoogle(asGoogleWould(event))).toEqual({ done: false, ...rest, readOnly: false });
}

describe('Google → AwakeN mapping (round trips with the push mapping)', () => {
  it('timed event', () => roundTrip(lecture));

  it('all-day event, end exclusive as stored', () =>
    roundTrip({ ...lecture, allDay: true, startAt: '2026-11-23', endAt: '2026-11-25' }));

  it('repeat (one of ours)', () => roundTrip({ ...lecture, recurrenceRule: 'RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR' }));

  it('custom rule with several lines', () =>
    roundTrip({ ...lecture, recurrenceRule: 'RRULE:FREQ=MONTHLY;BYDAY=2TU\nEXDATE;VALUE=DATE:20261208' }));

  it('custom reminders, and none at all', () => {
    roundTrip({ ...lecture, reminderMinutes: [0, 30, 1440] });
    roundTrip({ ...lecture, reminderMinutes: [] });
  });

  it('Google default reminders: null, never invented minutes', () => {
    roundTrip({ ...lecture, reminderMinutes: null });
    expect(fromGoogle(asGoogleWould(lecture, { reminders: { useDefault: true } }))?.reminderMinutes).toBeNull();
  });

  it('task (awakenKind = task)', () => roundTrip({ ...lecture, kind: 'task', description: null }));

  it('a time with an offset becomes UTC', () => {
    const resource = asGoogleWould(lecture, {
      start: { dateTime: '2026-11-23T09:00:00+05:30', timeZone: 'Asia/Kolkata' },
      end: { dateTime: '2026-11-23T10:00:00+05:30', timeZone: 'Asia/Kolkata' },
    });
    expect(fromGoogle(resource)).toMatchObject({ startAt: '2026-11-23T03:30:00.000Z', endAt: '2026-11-23T04:30:00.000Z' });
  });

  it('invitation (someone else organizes it): read-only', () => {
    const invite = asGoogleWould(lecture, { organizer: { email: 'prof@example.com' } });
    expect(fromGoogle(invite)).toMatchObject({ title: 'Algorithms lecture', readOnly: true });
  });

  it('special events (birthday, out of office) are read-only; working locations are skipped', () => {
    expect(fromGoogle(asGoogleWould(lecture, { eventType: 'birthday' }))?.readOnly).toBe(true);
    expect(isImportable(asGoogleWould(lecture, { eventType: 'workingLocation' }))).toBe(false);
  });

  it('a ticked task: a ✓ in front of the title, never on a whole series', () => {
    const task: MappableEvent = { ...lecture, kind: 'task', recurrenceRule: null, done: true };
    roundTrip(task);
    expect(toGooglePatch(task).summary).toBe(`✓ ${lecture.title}`);
    expect(toGooglePatch({ ...task, kind: 'event' }).summary).toBe(lecture.title);
    expect(toGooglePatch({ ...task, recurrenceRule: 'RRULE:FREQ=DAILY' }).summary).toBe(lecture.title);
  });

  it('one day of a series: Google’s ID for it, its original start, and a patch without a repeat', () => {
    expect(instanceIdFor('abc', '2026-11-24T03:30:00.000Z')).toBe('abc_20261124T033000Z');
    expect(instanceIdFor('abc', '2026-11-24')).toBe('abc_20261124');
    const day = (originalStartTime: GoogleEventResource['originalStartTime']) => originalStartOf({ id: 'x', originalStartTime });
    expect(day({ dateTime: '2026-11-24T09:00:00+05:30' })).toBe('2026-11-24T03:30:00.000Z');
    expect(day({ date: '2026-11-24' })).toBe('2026-11-24');
    expect(day(undefined)).toBeNull();
    expect(toGoogleDayPatch(lecture)).not.toHaveProperty('recurrence');
  });

  it('no title from Google: "(No title)"; no usable time: not imported', () => {
    expect(fromGoogle(asGoogleWould(lecture, { summary: undefined }))?.title).toBe('(No title)');
    expect(fromGoogle(asGoogleWould(lecture, { start: {}, end: {} }))).toBeNull();
  });

  it('localIdFor undoes googleIdFor, and ignores IDs Google made', () => {
    expect(localIdFor(googleIdFor(ID))).toBe(ID);
    expect(localIdFor('7kq2v3mlg2bd4c8s0t1r9ehh5o')).toBeNull();
  });
});
