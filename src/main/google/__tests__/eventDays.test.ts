import path from 'node:path';
import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it } from 'vitest';
import { occursOn } from '../../../core/calendar';
import type { EventInput } from '../../../shared/ipc';
import { runMigrations } from '../../db/migrate';
import {
  countDaysToReset,
  createEvent,
  deleteDay,
  deleteEvent,
  listEventsInRange,
  toggleTaskDone,
  updateDay,
  updateEvent,
} from '../../db/repositories/events';
import { listFailed, listPending, setSyncToken } from '../../db/repositories/eventSync';
import { DAY_NO_LONGER_REPEATS } from '../applyRemote';
import { EVENTS_URL, type CalendarReply, type CalendarRequest, type CalendarTransport } from '../calendarApi';
import { fromGoogle, instanceIdFor, originalStartOf, type GoogleEventResource } from '../eventMapping';
import { SyncQueue } from '../syncQueue';

/** Monday 23 November 2026, 9:00 in India. Repeats daily unless a test says otherwise. */
const lecture: EventInput = {
  title: 'Algorithms',
  description: null,
  kind: 'event',
  allDay: false,
  startAt: '2026-11-23T03:30:00.000Z',
  endAt: '2026-11-23T04:30:00.000Z',
  repeat: 'daily',
  reminderMinutes: [10],
};
const on = (day: number, time = '03:30') => `2026-11-${day}T${time}:00.000Z`;
const moved: EventInput = { ...lecture, repeat: null, startAt: on(24, '09:30'), endAt: on(24, '10:30') };

const startOf = (event: GoogleEventResource) => fromGoogle(event)?.startAt;

/**
 * A stand-in for Google Calendar that treats one-day changes the way the real one did when it was
 * tried out (docs/phase-7b.md): a new start resets them, a new title or description replaces the
 * days' own, reminders are always replaced, and every change renews the days' etags.
 */
class FakeGoogle implements CalendarTransport {
  readonly events = new Map<string, GoogleEventResource>();
  readonly sent: string[] = [];
  online = true;
  failNext: CalendarReply | null = null;
  /** `updated` on everything it saves. */
  clock = new Date('2026-11-22T10:00:00.000Z');
  private seq = 0;
  private readonly changedAt = new Map<string, number>();

  save(event: GoogleEventResource): GoogleEventResource {
    this.seq += 1;
    const saved = { ...event, etag: `"${this.seq}"`, updated: this.clock.toISOString() };
    this.events.set(event.id, saved);
    this.changedAt.set(event.id, this.seq);
    return saved;
  }

  /** One event, or one day of a series that has no change yet. */
  read(id: string): GoogleEventResource | null {
    const known = this.events.get(id);
    if (known) return known;
    const [seriesId, stamp] = id.split('_');
    const series = this.events.get(seriesId);
    const m = stamp && /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(stamp);
    const stored = series && fromGoogle(series);
    if (!m || !stored || series.status === 'cancelled') return null;
    const start = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.000Z`;
    if (start.slice(11) !== stored.startAt.slice(11) || !occursOn(stored, start.slice(0, 10))) return null;
    const length = Date.parse(stored.endAt) - Date.parse(stored.startAt);
    const { recurrence: _recurrence, ...rest } = series;
    return {
      ...rest,
      id,
      recurringEventId: seriesId,
      originalStartTime: { dateTime: start },
      start: { dateTime: start },
      end: { dateTime: new Date(Date.parse(start) + length).toISOString() },
    };
  }

  change(id: string, body: Partial<GoogleEventResource>): GoogleEventResource {
    const before = this.read(id)!;
    const merged = Object.fromEntries(Object.entries({ ...before, ...body }).filter(([, value]) => value !== null));
    const after = this.save(merged as unknown as GoogleEventResource);
    const stored = fromGoogle(after)!;
    for (const day of [...this.events.values()].filter((e) => e.recurringEventId === id)) {
      const next: GoogleEventResource = { ...day };
      if (startOf(after) !== startOf(before) || !occursOn(stored, originalStartOf(day)!.slice(0, 10))) {
        next.status = 'cancelled';
        delete next.recurringEventId;
        delete next.originalStartTime;
      }
      if (after.summary !== before.summary) next.summary = after.summary;
      if (after.description !== before.description) next.description = after.description;
      if (body.reminders) next.reminders = body.reminders;
      this.save(next);
    }
    return after;
  }

  async send({ method, url, data, headers }: CalendarRequest): Promise<CalendarReply> {
    if (!this.online) return { kind: 'offline' };
    const { pathname, searchParams } = new URL(url);
    const id = decodeURIComponent(pathname.slice(new URL(EVENTS_URL).pathname.length + 1));
    const reply = (status: number, body: unknown = null): CalendarReply => ({
      kind: 'response',
      status,
      data: structuredClone(body),
    });
    if (method === 'GET' && !id) {
      const since = Number(searchParams.get('syncToken') ?? 0);
      const items = [...this.events.values()].filter((e) => this.changedAt.get(e.id)! > since);
      // Days before their series, as the real one can do.
      return reply(200, { items: items.reverse(), nextSyncToken: String(this.seq) });
    }
    this.sent.push(`${method} ${id || (data as { summary: string }).summary}`);
    if (this.failNext && method !== 'GET') {
      const failure = this.failNext;
      this.failNext = null;
      return failure;
    }
    if (method === 'POST') {
      const body = data as GoogleEventResource;
      if (this.events.has(body.id)) return reply(409);
      return reply(200, this.save({ ...body, status: 'confirmed', organizer: { self: true } }));
    }
    const current = this.read(id);
    if (!current) return reply(404);
    if (method === 'GET') return reply(200, current);
    if (headers?.['If-Match'] && headers['If-Match'] !== current.etag) return reply(412);
    if (method === 'PATCH') return reply(200, this.change(id, data as Partial<GoogleEventResource>));
    if (current.status === 'cancelled') return reply(410);
    this.save({ ...current, status: 'cancelled' });
    return reply(204);
  }

  async refreshAccess() {
    return 'ok' as const;
  }

  rejectSignIn() {}
}

let db: Database.Database;
let google: FakeGoogle;
let queue: SyncQueue;
let now: Date;

/** A new, empty AwakeN connected to the same Google calendar. */
function freshApp() {
  db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  runMigrations(db, path.resolve(__dirname, '../../../../migrations'));
  queue = new SyncQueue({
    db,
    transport: google,
    connection: () => 'on',
    isOnline: () => google.online,
    now: () => now,
    timers: { set: () => 0, clear: () => {} },
  });
}

beforeEach(() => {
  now = new Date('2026-11-22T11:00:00.000Z');
  google = new FakeGoogle();
  freshApp();
});

/** What the calendar shows from the 23rd to the 27th: "24 09:30 Title". */
const shown = () =>
  listEventsInRange(db, '2026-11-23', '2026-11-27').map(
    (o) => `${o.startAt.slice(8, 10)} ${o.startAt.slice(11, 16)} ${o.event.title}`,
  );
/** The same for Google's own calendar. */
const inGoogle = (seriesId: string) =>
  [23, 24, 25, 26, 27]
    .map((day) => google.read(instanceIdFor(seriesId, on(day))))
    .filter((e): e is GoogleEventResource => e !== null && e.status !== 'cancelled')
    .map((e) => `${startOf(e)!.slice(8, 10)} ${startOf(e)!.slice(11, 16)} ${e.summary}`);
const rows = () => (db.prepare('SELECT COUNT(*) AS n FROM events').get() as { n: number }).n;
const googleIdOf = (id: string) => id.replace(/-/g, '');

/** A daily series already in both places. */
async function syncedSeries(input = lecture) {
  const series = createEvent(db, input, now, true);
  await queue.syncNow();
  google.sent.length = 0;
  return { id: series.id, googleId: googleIdOf(series.id) };
}

const EVERY_DAY = [23, 24, 25, 26, 27].map((day) => `${day} 03:30 Algorithms`);
const LATER = EVERY_DAY.map((day) => day.replace('03:30', '05:30'));

describe('this day only', () => {
  it('a moved and a deleted day change here and in Google, and nothing else does', async () => {
    const { id, googleId } = await syncedSeries();
    updateDay(db, id, on(24), { ...moved, title: 'Lab' }, now, true);
    deleteDay(db, id, on(25), now, true);
    const expected = ['23 03:30 Algorithms', '24 09:30 Lab', '26 03:30 Algorithms', '27 03:30 Algorithms'];
    expect(shown()).toEqual(expected);

    await queue.syncNow();
    expect(inGoogle(googleId)).toEqual(expected);
    expect(listPending(db)).toEqual([]);

    // Coming back from Google changes nothing and makes no copies.
    const before = rows();
    await queue.syncNow();
    expect(shown()).toEqual(expected);
    expect(rows()).toBe(before);
    expect(listFailed(db)).toEqual([]);
  });

  it('a changed day can be changed again; a time the series doesn’t have is refused', async () => {
    const { id, googleId } = await syncedSeries();
    updateDay(db, id, on(24), moved, now, true);
    await queue.syncNow();
    const again = { ...moved, title: 'Moved twice', startAt: on(24, '12:30'), endAt: on(24, '13:30') };
    updateDay(db, id, on(24), again, now, true);
    await queue.syncNow();
    expect(shown()[1]).toBe('24 12:30 Moved twice');
    expect(inGoogle(googleId)[1]).toBe('24 12:30 Moved twice');
    expect(listFailed(db)).toEqual([]);
    expect(() => updateDay(db, id, on(24, '05:00'), moved, now, true)).toThrow('does not repeat on that day');
  });

  it('saving a day without changing anything isn’t a one-day change', async () => {
    const { id } = await syncedSeries();
    updateDay(db, id, on(24), { ...lecture, repeat: null, startAt: on(24), endAt: on(24, '04:30') }, now, true);
    expect(rows()).toBe(1);
    expect(listPending(db)).toEqual([]);
  });

  it('(e) made offline on a new series: the series goes first, then the day', async () => {
    google.online = false;
    const series = createEvent(db, lecture, now, true);
    // Even with an older change time than the series.
    updateDay(db, series.id, on(24), moved, new Date(now.getTime() - 60_000), true);
    await queue.syncNow();
    expect(google.sent).toEqual([]);

    google.online = true;
    await queue.syncNow();
    const dayId = instanceIdFor(googleIdOf(series.id), on(24));
    expect(google.sent).toEqual(['POST Algorithms', `GET ${dayId}`, `PATCH ${dayId}`]);
    expect(inGoogle(googleIdOf(series.id))[1]).toBe('24 09:30 Algorithms');
  });

  it('(e) the day waits while Google refuses its series', async () => {
    const series = createEvent(db, lecture, now, true);
    updateDay(db, series.id, on(24), moved, now, true);
    google.failNext = { kind: 'response', status: 400, data: { error: { message: 'Nope' } } };
    await queue.syncNow();
    expect(google.sent).toEqual(['POST Algorithms']);
    expect(listPending(db)).toHaveLength(1);

    queue.retry(series.id);
    await queue.run();
    expect(listPending(db)).toEqual([]);
    expect(inGoogle(googleIdOf(series.id))[1]).toBe('24 09:30 Algorithms');
  });

  it('stays in AwakeN with a series that was never uploaded, and is uploaded along with it', async () => {
    const series = createEvent(db, lecture, now, false);
    updateDay(db, series.id, on(24), moved, now, true);
    deleteDay(db, series.id, on(25), now, true);
    await queue.syncNow();
    expect(google.sent).toEqual([]);
    expect(queue.getStatus().localOnly).toBe(1);
    expect(queue.uploadLocal()).toBe(1);
    await queue.run();
    expect(inGoogle(googleIdOf(series.id))).toEqual(shown());
  });
});

describe('(f) ticks on a repeating task', () => {
  it('stay with their day when it’s moved, here or in Google', async () => {
    const task: EventInput = { ...lecture, kind: 'task', title: 'Report' };
    const { id, googleId } = await syncedSeries(task);
    toggleTaskDone(db, id, '2026-11-24', now);
    updateDay(db, id, on(24), { ...task, repeat: null, startAt: on(26, '09:30'), endAt: on(26, '10:00') }, now, true);
    const done = () =>
      listEventsInRange(db, '2026-11-23', '2026-11-27').filter((o) => o.done).map((o) => o.startAt);
    expect(done()).toEqual([on(26, '09:30')]);

    await queue.syncNow();
    google.change(instanceIdFor(googleId, on(24)), {
      start: { dateTime: on(27, '09:30') },
      end: { dateTime: on(27, '10:00') },
    });
    await queue.syncNow();
    expect(done()).toEqual([on(27, '09:30')]);

    // Unticking it from its new place, and ticking it again.
    const day = listEventsInRange(db, '2026-11-27', '2026-11-27').find((o) => o.done)!;
    expect(toggleTaskDone(db, day.event.id, undefined, now)).toBe(false);
    expect(toggleTaskDone(db, day.event.id, undefined, now)).toBe(true);
    expect(db.prepare('SELECT eventId, day FROM event_completions').all()).toEqual([{ eventId: id, day: '2026-11-24' }]);
  });
});

describe('every repeat', () => {
  it('a new title keeps moved and deleted days, and a day’s own title, in both places', async () => {
    const { id, googleId } = await syncedSeries();
    updateDay(db, id, on(24), { ...moved, title: 'Lab' }, now, true);
    updateDay(db, id, on(26), { ...moved, startAt: on(26, '09:30'), endAt: on(26, '10:30') }, now, true);
    deleteDay(db, id, on(25), now, true);
    await queue.syncNow();

    updateEvent(db, id, { ...lecture, title: 'Algorithms 2' }, now, true);
    const expected = ['23 03:30 Algorithms 2', '24 09:30 Lab', '26 09:30 Algorithms 2', '27 03:30 Algorithms 2'];
    expect(shown()).toEqual(expected);
    await queue.syncNow();
    expect(inGoogle(googleId)).toEqual(expected);
    await queue.syncNow();
    expect(shown()).toEqual(expected);
    expect(listFailed(db)).toEqual([]);
    expect(listPending(db)).toEqual([]);
  });

  it('a day’s own reminders survive any change to the series', async () => {
    const { id, googleId } = await syncedSeries();
    updateDay(db, id, on(24), { ...moved, reminderMinutes: [60] }, now, true);
    await queue.syncNow();
    updateEvent(db, id, { ...lecture, description: 'Room 4' }, now, true);
    await queue.syncNow();
    await queue.syncNow();
    const kept = { reminderMinutes: [60], description: 'Room 4' };
    expect(fromGoogle(google.read(instanceIdFor(googleId, on(24)))!)).toMatchObject(kept);
    expect(listEventsInRange(db, '2026-11-24', '2026-11-24')[0].event).toMatchObject(kept);
  });

  it.each<[string, Partial<EventInput>, string[]]>([
    ['a new time', { startAt: on(23, '05:30'), endAt: on(23, '06:30') }, LATER],
    ['only a new end', { endAt: on(23, '05:30') }, EVERY_DAY],
    ['a new repeat', { repeat: 'weekdays' }, EVERY_DAY],
  ])('%s: refused until confirmed, then resets every day in both places', async (_name, change, expected) => {
    const { id, googleId } = await syncedSeries();
    updateDay(db, id, on(24), { ...moved, title: 'Lab' }, now, true);
    deleteDay(db, id, on(25), now, true);
    await queue.syncNow();
    const before = shown();

    expect(() => updateEvent(db, id, { ...lecture, ...change }, now, true)).toThrow('nothing was saved');
    expect(shown()).toEqual(before);
    expect(listPending(db)).toEqual([]);

    updateEvent(db, id, { ...lecture, ...change }, now, true, true);
    expect(shown()).toEqual(expected);
    await queue.syncNow();
    await queue.syncNow();
    expect(shown()).toEqual(expected);
    const live = [...google.events.values()].filter((e) => e.status !== 'cancelled');
    expect(live.filter((e) => e.summary === 'Lab')).toEqual([]);
    if (!change.startAt) expect(inGoogle(googleId)).toEqual(expected);
    else expect(live).toHaveLength(1);
    expect(listFailed(db)).toEqual([]);
    expect(listPending(db)).toEqual([]);
  });

  it('deleting a series takes its one-day changes along', async () => {
    const { id, googleId } = await syncedSeries();
    updateDay(db, id, on(24), moved, now, true);
    await queue.syncNow();
    updateDay(db, id, on(26), { ...moved, startAt: on(26, '09:30'), endAt: on(26, '10:30') }, now, true);
    deleteEvent(db, id, now, true);
    expect(shown()).toEqual([]);
    await queue.syncNow();
    expect(google.events.get(googleId)!.status).toBe('cancelled');
    expect(listPending(db)).toEqual([]);
    expect(listFailed(db)).toEqual([]);
  });
});

describe('from Google', () => {
  it('changed and deleted days arrive with their series, whatever the order', async () => {
    const { googleId } = await syncedSeries();
    google.change(instanceIdFor(googleId, on(24)), {
      summary: 'Lab',
      start: { dateTime: on(24, '09:30') },
      end: { dateTime: on(24, '10:30') },
    });
    // A deleted day with only the fields Google promises.
    google.save({
      id: instanceIdFor(googleId, on(25)),
      status: 'cancelled',
      recurringEventId: googleId,
      originalStartTime: { dateTime: on(25) },
    });
    const expected = ['23 03:30 Algorithms', '24 09:30 Lab', '26 03:30 Algorithms', '27 03:30 Algorithms'];
    await queue.syncNow();
    expect(shown()).toEqual(expected);

    // A new database gets the same picture from one full sync.
    freshApp();
    await queue.syncNow();
    expect(shown()).toEqual(expected);
  });

  it('a new time for the series in Google clears its one-day changes here', async () => {
    const { id, googleId } = await syncedSeries();
    updateDay(db, id, on(24), moved, now, true);
    deleteDay(db, id, on(25), now, true);
    await queue.syncNow();
    google.change(googleId, { start: { dateTime: on(23, '05:30') }, end: { dateTime: on(23, '06:30') } });
    await queue.syncNow();
    expect(shown()).toEqual(LATER);
  });

  it('a change made here to a day the repeat no longer has is kept, and shown as failed', async () => {
    const { id, googleId } = await syncedSeries();
    google.change(googleId, { start: { dateTime: on(23, '05:30') }, end: { dateTime: on(23, '06:30') } });
    updateDay(db, id, on(24), { ...moved, title: 'Lab' }, now, true);
    await queue.syncNow();
    expect(listFailed(db)).toMatchObject([{ title: 'Lab', error: DAY_NO_LONGER_REPEATS, conflict: false }]);
    expect(shown()).toContain('24 09:30 Lab');
    // It never becomes an event of its own in Google.
    expect([...google.events.values()].filter((e) => e.summary === 'Lab')).toEqual([]);

    deleteDay(db, id, on(24), now, true);
    await queue.syncNow();
    expect(listFailed(db)).toEqual([]);
  });

  it('a series deleted in Google keeps a day changed here until you decide', async () => {
    const { id, googleId } = await syncedSeries();
    google.save({ ...google.read(googleId)!, status: 'cancelled' });
    updateDay(db, id, on(24), { ...moved, title: 'Lab' }, now, true);
    await queue.syncNow();
    expect(shown()).toContain('24 09:30 Lab');
    expect(listFailed(db)).toMatchObject([{ id, conflict: false }]);

    // Retry puts the series back in Google, and then the day.
    queue.retry(id);
    await queue.run();
    expect(inGoogle(googleId)[1]).toBe('24 09:30 Lab');
    expect(listFailed(db)).toEqual([]);
    expect(listPending(db)).toEqual([]);
  });

  it('the same day changed in both places: the newer one wins, with a note', async () => {
    const { id, googleId } = await syncedSeries();
    const dayId = instanceIdFor(googleId, on(24));
    updateDay(db, id, on(24), { ...moved, title: 'Mine' }, new Date('2026-11-22T10:30:00Z'), true);
    google.clock = new Date('2026-11-22T10:45:00Z');
    google.change(dayId, { summary: 'Theirs' });
    await queue.syncNow();
    expect(shown()[1]).toBe('24 03:30 Theirs');
    expect(listFailed(db)).toMatchObject([{ conflict: true }]);
    expect(listFailed(db)[0].error).toContain('“Mine”');

    updateDay(db, id, on(24), { ...moved, title: 'Mine again' }, new Date('2026-11-22T12:00:00Z'), true);
    google.clock = new Date('2026-11-22T11:30:00Z');
    google.change(dayId, { summary: 'Theirs again' });
    await queue.syncNow();
    expect(google.read(dayId)!.summary).toBe('Mine again');
    expect(listFailed(db)[0].error).toContain('“Theirs again”');
  });

  it('a day deleted in Google but edited here is kept, and Retry restores it there', async () => {
    const { id, googleId } = await syncedSeries();
    const dayId = instanceIdFor(googleId, on(24));
    updateDay(db, id, on(24), { ...moved, title: 'Mine' }, now, true);
    google.save({ ...google.read(dayId)!, status: 'cancelled' });
    await queue.syncNow();
    const [failed] = listFailed(db);
    expect(failed).toMatchObject({ title: 'Mine', conflict: false });
    queue.retry(failed.id);
    await queue.run();
    expect(google.read(dayId)).toMatchObject({ status: 'confirmed', summary: 'Mine' });
    expect(listFailed(db)).toEqual([]);
  });

  it('Google’s newer version of a series cancels a reset made here: the one-day changes come back', async () => {
    const { id, googleId } = await syncedSeries();
    updateDay(db, id, on(24), { ...moved, title: 'Lab' }, now, true);
    await queue.syncNow();
    updateEvent(db, id, { ...lecture, endAt: on(23, '05:30') }, new Date('2026-11-22T11:10:00Z'), true, true);
    google.clock = new Date('2026-11-22T11:20:00Z');
    google.change(googleId, { description: 'Room 4' });
    await queue.syncNow();
    await queue.syncNow();
    expect(shown()[1]).toBe('24 09:30 Lab');
    expect(inGoogle(googleId)[1]).toBe('24 09:30 Lab');
    expect(listPending(db)).toEqual([]);
  });

  it('invitations: a changed day is read-only too, and one day on its own is a normal event', async () => {
    const invite = { status: 'confirmed' as const, organizer: { self: false }, reminders: { useDefault: true } };
    google.save({
      ...invite,
      id: 'inv',
      summary: 'Standup',
      recurrence: ['RRULE:FREQ=DAILY'],
      start: { dateTime: on(23) },
      end: { dateTime: on(23, '04:30') },
    });
    google.change(instanceIdFor('inv', on(24)), {
      start: { dateTime: on(24, '09:30') },
      end: { dateTime: on(24, '10:30') },
    });
    google.save({
      ...invite,
      id: 'other_20261125T033000Z',
      recurringEventId: 'other',
      originalStartTime: { dateTime: on(25) },
      summary: 'Guest',
      start: { dateTime: on(25) },
      end: { dateTime: on(25, '04:30') },
    });
    await queue.syncNow();
    expect(shown()).toContain('24 09:30 Standup');
    expect(shown()).toContain('25 03:30 Guest');
    const day = listEventsInRange(db, '2026-11-24', '2026-11-24')[0];
    expect(day.event.readOnly).toBe(true);
    expect(() => updateDay(db, day.series!.id, day.originalStart!, moved, now, true)).toThrow('Only the organizer');
    expect(() => deleteDay(db, day.series!.id, day.originalStart!, now, true)).toThrow('Only the organizer');
  });
});

describe('(d) the one full sync after updating', () => {
  it('makes no duplicates and keeps changes that weren’t pushed yet', async () => {
    const { id, googleId } = await syncedSeries();
    const dentist = { ...lecture, title: 'Dentist', repeat: null, startAt: on(26, '07:30'), endAt: on(26, '08:30') };
    const single = createEvent(db, dentist, now, true);
    updateDay(db, id, on(24), moved, now, true);
    await queue.syncNow();
    // As a database from before 7b: no memory of what Google had, and a day changed only in Google.
    db.prepare('UPDATE events SET syncedCopy = NULL').run();
    google.change(instanceIdFor(googleId, on(27)), { summary: 'Changed in Google' });

    google.online = false;
    const later = { ...dentist, title: 'Dentist (moved)', startAt: on(26, '11:30'), endAt: on(26, '12:30') };
    updateEvent(db, single.id, later, now, true);
    createEvent(db, { ...dentist, title: 'New here', startAt: on(23, '13:30'), endAt: on(23, '14:30') }, now, true);
    deleteDay(db, id, on(25), now, true);
    expect(listPending(db)).toHaveLength(3);

    setSyncToken(db, null);
    google.online = true;
    await queue.syncNow();
    const expected = [
      '23 03:30 Algorithms',
      '23 13:30 New here',
      '24 09:30 Algorithms',
      '26 03:30 Algorithms',
      '26 11:30 Dentist (moved)',
      '27 03:30 Changed in Google',
    ];
    expect(shown()).toEqual(expected);
    expect(listPending(db)).toEqual([]);
    expect(listFailed(db)).toEqual([]);
    expect(google.events.get(googleIdOf(single.id))!.summary).toBe('Dentist (moved)');

    const count = rows();
    setSyncToken(db, null);
    await queue.syncNow();
    expect(shown()).toEqual(expected);
    expect(rows()).toBe(count);
  });
});

describe('task ticks (7c)', () => {
  const task: EventInput = { ...lecture, kind: 'task', title: 'Report', endAt: on(23, '04:00') };
  const single: EventInput = { ...task, repeat: null };
  const ticked = () =>
    listEventsInRange(db, '2026-11-23', '2026-11-27')
      .filter((o) => o.done)
      .map((o) => `${o.startAt.slice(8, 10)} ${o.startAt.slice(11, 16)}`);
  const titles = (googleId: string) => inGoogle(googleId).map((line) => line.slice(9));
  const settled = () => {
    expect(listPending(db)).toEqual([]);
    expect(listFailed(db)).toEqual([]);
  };

  it('a one-off task: ticked here shows ✓ in Google, and unticking takes it away', async () => {
    const { id, googleId } = await syncedSeries(single);
    toggleTaskDone(db, id, undefined, now, true);
    await queue.syncNow();
    expect(google.read(googleId)!.summary).toBe('✓ Report');
    await queue.syncNow();
    expect(shown()).toEqual(['23 03:30 Report']);
    expect(ticked()).toEqual(['23 03:30']);
    toggleTaskDone(db, id, undefined, now, true);
    await queue.syncNow();
    expect(google.read(googleId)!.summary).toBe('Report');
    settled();
  });

  it('a one-off task: adding or removing the ✓ in Google ticks or unticks it here', async () => {
    const { googleId } = await syncedSeries(single);
    google.change(googleId, { summary: '✅Report' });
    await queue.syncNow();
    expect(shown()).toEqual(['23 03:30 Report']);
    expect(ticked()).toEqual(['23 03:30']);
    google.change(googleId, { summary: 'Report' });
    await queue.syncNow();
    expect(ticked()).toEqual([]);
    settled();
  });

  it('a ✓ on an ordinary event is just part of its title', async () => {
    const { googleId } = await syncedSeries({ ...lecture, repeat: null });
    google.change(googleId, { summary: '✓ Algorithms' });
    await queue.syncNow();
    expect(shown()).toEqual(['23 03:30 ✓ Algorithms']);
    expect(ticked()).toEqual([]);
  });

  it('ticked here and in Google at once: no conflict', async () => {
    const { id, googleId } = await syncedSeries(single);
    toggleTaskDone(db, id, undefined, now, true);
    google.change(googleId, { summary: '✓ Report' });
    await queue.syncNow();
    expect(ticked()).toEqual(['23 03:30']);
    settled();
  });

  it('a repeating task: only the ticked day gets the ✓, both ways', async () => {
    const { id, googleId } = await syncedSeries(task);
    toggleTaskDone(db, id, '2026-11-24', now, true);
    await queue.syncNow();
    expect(titles(googleId)).toEqual(['Report', '✓ Report', 'Report', 'Report', 'Report']);

    google.change(instanceIdFor(googleId, on(26)), { summary: '✓ Report' });
    await queue.syncNow();
    expect(ticked()).toEqual(['24 03:30', '26 03:30']);
    expect(shown()).toHaveLength(5);

    google.change(instanceIdFor(googleId, on(24)), { summary: 'Report' });
    await queue.syncNow();
    expect(ticked()).toEqual(['26 03:30']);

    const day = listEventsInRange(db, '2026-11-26', '2026-11-26')[0];
    expect(toggleTaskDone(db, day.event.id, undefined, now, true)).toBe(false);
    await queue.syncNow();
    expect(titles(googleId)).toEqual(Array(5).fill('Report'));
    settled();
  });

  it('made and ticked offline: the task goes first, then the tick', async () => {
    google.online = false;
    const series = createEvent(db, task, now, true);
    toggleTaskDone(db, series.id, '2026-11-24', now, true);
    expect(listPending(db)).toHaveLength(2);
    google.online = true;
    await queue.syncNow();
    expect(titles(googleIdOf(series.id))[1]).toBe('✓ Report');
    settled();
  });

  it('ticks from before 7c are sent once', async () => {
    const { id, googleId } = await syncedSeries(task);
    const one = createEvent(db, { ...single, title: 'Bill' }, now, true);
    await queue.syncNow();
    const at = now.toISOString();
    db.prepare('UPDATE events SET completedAt = ? WHERE id = ?').run(at, one.id);
    db.prepare('INSERT INTO event_completions VALUES (?, ?, ?, ?, ?, ?, NULL)').run('c1', id, '2026-11-25', at, at, at);
    await queue.syncNow();
    expect(google.read(googleIdOf(one.id))!.summary).toBe('✓ Bill');
    expect(titles(googleId)[2]).toBe('✓ Report');
    settled();
    google.sent.length = 0;
    await queue.syncNow();
    expect(google.sent).toEqual([]);
  });

  it('renaming every repeat keeps the ticks, here or in Google', async () => {
    const { id, googleId } = await syncedSeries(task);
    toggleTaskDone(db, id, '2026-11-24', now, true);
    await queue.syncNow();
    updateEvent(db, id, { ...task, title: 'Essay' }, now, true);
    await queue.syncNow();
    expect(titles(googleId)[1]).toBe('✓ Essay');

    google.change(googleId, { summary: 'Thesis' });
    await queue.syncNow();
    await queue.syncNow();
    expect(titles(googleId)).toEqual(['Thesis', '✓ Thesis', 'Thesis', 'Thesis', 'Thesis']);
    expect(ticked()).toEqual(['24 03:30']);
    settled();
  });

  it('a new time for every repeat keeps the ticks without a warning, here or in Google', async () => {
    const { id, googleId } = await syncedSeries(task);
    toggleTaskDone(db, id, '2026-11-24', now, true);
    await queue.syncNow();
    const later = { ...task, startAt: on(23, '05:30'), endAt: on(23, '06:00') };
    expect(countDaysToReset(db, id, later)).toBe(0);
    updateEvent(db, id, later, now, true);
    await queue.syncNow();
    expect(google.read(instanceIdFor(googleId, on(24, '05:30')))!.summary).toBe('✓ Report');
    expect(ticked()).toEqual(['24 05:30']);

    google.change(googleId, { start: { dateTime: on(23, '07:30') }, end: { dateTime: on(23, '08:00') } });
    await queue.syncNow();
    await queue.syncNow();
    expect(google.read(instanceIdFor(googleId, on(24, '07:30')))!.summary).toBe('✓ Report');
    expect(ticked()).toEqual(['24 07:30']);
    expect(shown()).toHaveLength(5);
    settled();
  });

  it('a tick not sent yet follows a series that got a new time in Google', async () => {
    const { id, googleId } = await syncedSeries(task);
    toggleTaskDone(db, id, '2026-11-24', now, true);
    google.change(googleId, { start: { dateTime: on(23, '05:30') }, end: { dateTime: on(23, '06:00') } });
    await queue.syncNow();
    expect(google.read(instanceIdFor(googleId, on(24, '05:30')))!.summary).toBe('✓ Report');
    expect(ticked()).toEqual(['24 05:30']);
    expect(shown()).toHaveLength(5);
    settled();
  });
});
