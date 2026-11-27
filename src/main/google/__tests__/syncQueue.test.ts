import path from 'node:path';
import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it } from 'vitest';
import type { EventInput, SyncStatus } from '../../../shared/ipc';
import { runMigrations } from '../../db/migrate';
import {
  createEvent,
  deleteEvent,
  getEvent,
  READ_ONLY_MESSAGE,
  toggleTaskDone,
  updateEvent,
} from '../../db/repositories/events';
import { dismissNote, getPushItem, listFailed, listPending } from '../../db/repositories/eventSync';
import type { CalendarReply, CalendarRequest, CalendarTransport } from '../calendarApi';
import { EVENTS_URL } from '../calendarApi';
import { googleIdFor } from '../eventMapping';
import { CHANGED_IN_GOOGLE, PULL_EVERY_MS, PUSH_EVERY_MS, SyncQueue, type SyncQueueOptions, type Timers } from '../syncQueue';
import { DELETED_IN_GOOGLE_EDITED_HERE } from '../applyRemote';
import type { GoogleEventResource } from '../eventMapping';
import { accountChangeFor, linkIfSafe } from '../linkedAccount';
import { FULL_SYNC_DAYS } from '../pullSync';
import {
  getLinkedEmail,
  getSyncToken,
  setLinkedEmail,
  setSyncToken,
} from '../../db/repositories/eventSync';

const NOW = new Date('2026-11-22T10:00:00.000Z');

const lecture: EventInput = {
  title: 'Algorithms lecture',
  description: null,
  kind: 'event',
  allDay: false,
  startAt: '2026-11-23T03:30:00.000Z',
  endAt: '2026-11-23T04:30:00.000Z',
  repeat: null,
  reminderMinutes: [10],
};

const ok = (data: unknown, status = 200): CalendarReply => ({ kind: 'response', status, data });
const status = (code: number, message = 'Nope'): CalendarReply => ({
  kind: 'response',
  status: code,
  data: { error: { code, message } },
});
const OFFLINE: CalendarReply = { kind: 'offline' };

/**
 * A fake HTTP layer: answers each request with the next scripted reply (or a function of the
 * request) and records what was sent, so tests can check the method, URL, body and headers.
 */
interface FakeTransport extends CalendarTransport {
  sent: CalendarRequest[];
  replies: (CalendarReply | ((request: CalendarRequest) => CalendarReply))[];
  refreshes: ('ok' | 'offline' | 'signed-out')[];
  refreshCalls: number;
  rejected: boolean;
}

function fakeTransport(): FakeTransport {
  const fake: FakeTransport = {
    sent: [] as CalendarRequest[],
    replies: [] as (CalendarReply | ((request: CalendarRequest) => CalendarReply))[],
    refreshes: [] as ('ok' | 'offline' | 'signed-out')[],
    refreshCalls: 0,
    rejected: false,
    async send(request: CalendarRequest): Promise<CalendarReply> {
      fake.sent.push(structuredClone(request));
      const next = fake.replies.shift();
      if (!next) throw new Error(`Unexpected request: ${request.method} ${request.url}`);
      return typeof next === 'function' ? next(request) : next;
    },
    async refreshAccess() {
      fake.refreshCalls += 1;
      return fake.refreshes.shift() ?? 'ok';
    },
    rejectSignIn() {
      fake.rejected = true;
    },
  };
  return fake;
}

/** Timers that never fire on their own; tests read the delays asked for, and can fire them. */
function fakeTimers() {
  const delays: number[] = [];
  const scheduled: { callback: () => void; ms: number }[] = [];
  const timers: Timers = {
    set: (callback: () => void, ms: number) => {
      scheduled.push({ callback, ms });
      return delays.push(ms);
    },
    clear: () => {},
  };
  return { timers, delays, scheduled };
}

let db: Database.Database;
beforeEach(() => {
  db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  runMigrations(db, path.resolve(__dirname, '../../../../migrations'));
});

function setup(
  options: { connection?: SyncStatus['connection']; online?: boolean; overrides?: Partial<SyncQueueOptions> } = {},
) {
  const transport = fakeTransport();
  const { timers, delays, scheduled } = fakeTimers();
  const statuses: SyncStatus[] = [];
  const state = { connection: options.connection ?? 'on', online: options.online ?? true, now: NOW };
  const queue = new SyncQueue({
    db,
    transport,
    connection: () => state.connection,
    isOnline: () => state.online,
    onStatus: (s: SyncStatus) => statuses.push(s),
    now: () => state.now,
    timers,
    ...options.overrides,
  });
  return { queue, transport, delays, scheduled, statuses, state };
}

/** Google's copy of the event addSynced() made (ID g1), as it is after a change there. */
function googleEvent(extra: Partial<GoogleEventResource> = {}): GoogleEventResource {
  return {
    id: 'g1',
    etag: '"e2"',
    status: 'confirmed',
    updated: '2026-11-22T10:05:00.000Z',
    summary: 'Algorithms lecture',
    start: { dateTime: lecture.startAt, timeZone: 'Asia/Kolkata' },
    end: { dateTime: lecture.endAt, timeZone: 'Asia/Kolkata' },
    reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 10 }] },
    organizer: { email: 'me@example.com', self: true },
    eventType: 'default',
    ...extra,
  };
}

/** One page of events.list. */
const page = (items: GoogleEventResource[], next: { nextSyncToken?: string; nextPageToken?: string } = { nextSyncToken: 't2' }) =>
  ok({ items, ...next });

const params = (request: CalendarRequest) => new URL(request.url).searchParams;

/** A new event saved while Google is connected ('pending'). */
const addPending = (input = lecture) => createEvent(db, input, NOW, true);

/** An event Google already has, with ID g1 and etag "e1". */
function addSynced() {
  const event = addPending();
  db.prepare(`UPDATE events SET syncState = 'synced', googleEventId = 'g1', googleEtag = '"e1"' WHERE id = ?`).run(
    event.id,
  );
  return getEvent(db, event.id);
}

const stored = (id: string) => getPushItem(db, id)!.event;

describe('SyncQueue: push', () => {
  it('new event: inserted into the primary calendar, then synced with Google’s ID and etag', async () => {
    const { queue, transport } = setup();
    const event = addPending();
    expect(event.syncState).toBe('pending');
    transport.replies.push(ok({ id: googleIdFor(event.id), etag: '"e1"' }));

    await queue.run();

    expect(transport.sent).toHaveLength(1);
    expect(transport.sent[0]).toMatchObject({ method: 'POST', url: EVENTS_URL, data: { summary: 'Algorithms lecture' } });
    expect(stored(event.id)).toMatchObject({ syncState: 'synced', googleEventId: googleIdFor(event.id), googleEtag: '"e1"' });
    expect(queue.getStatus()).toMatchObject({ pending: 0, failed: 0, lastSyncedAt: NOW.toISOString(), offline: false });
  });

  it('edit: patched with If-Match, and the new etag is kept', async () => {
    const { queue, transport } = setup();
    const event = addSynced();
    updateEvent(db, event.id, { ...lecture, title: 'Algorithms (moved)' }, NOW, true);
    expect(stored(event.id).syncState).toBe('pending');
    transport.replies.push(ok({ id: 'g1', etag: '"e2"' }));

    await queue.run();

    expect(transport.sent[0]).toMatchObject({
      method: 'PATCH',
      url: `${EVENTS_URL}/g1`,
      headers: { 'If-Match': '"e1"' },
      data: { summary: 'Algorithms (moved)' },
    });
    expect(stored(event.id)).toMatchObject({ syncState: 'synced', googleEtag: '"e2"' });
  });

  it('delete: removed in Google with If-Match; the local row stays, deleted, until then', async () => {
    const { queue, transport } = setup();
    const event = addSynced();
    deleteEvent(db, event.id, NOW, true);
    expect(stored(event.id)).toMatchObject({ syncState: 'pending', deletedAt: NOW.toISOString() });
    transport.replies.push(ok('', 204));

    await queue.run();

    expect(transport.sent[0]).toMatchObject({ method: 'DELETE', url: `${EVENTS_URL}/g1`, headers: { 'If-Match': '"e1"' } });
    expect(stored(event.id)).toMatchObject({ syncState: 'synced', deletedAt: NOW.toISOString() });
  });

  it('delete of something Google already removed (410) counts as done', async () => {
    const { queue, transport } = setup();
    const event = addSynced();
    deleteEvent(db, event.id, NOW, true);
    transport.replies.push(status(410, 'Resource has been deleted'));
    await queue.run();
    expect(stored(event.id).syncState).toBe('synced');
  });

  it('offline: nothing is sent, changes stay pending and a retry is scheduled', async () => {
    const { queue, transport, delays, state } = setup({ online: false });
    const event = addPending();

    await queue.run();
    expect(transport.sent).toHaveLength(0);
    expect(stored(event.id).syncState).toBe('pending');
    expect(queue.getStatus()).toMatchObject({ pending: 1, offline: true, lastSyncedAt: null });
    expect(delays.at(-1)).toBe(15_000);

    // Back online: the waiting change goes up.
    state.online = true;
    transport.replies.push(ok({ id: 'g1', etag: '"e1"' }));
    await queue.run();
    expect(stored(event.id).syncState).toBe('synced');
    expect(queue.getStatus().offline).toBe(false);
  });

  it('network failure mid-pass: stays pending and backs off further each time', async () => {
    const { queue, transport, delays } = setup();
    const event = addPending();
    transport.replies.push(OFFLINE, OFFLINE, OFFLINE);

    await queue.run();
    await queue.run();
    await queue.run();

    expect(stored(event.id)).toMatchObject({ syncState: 'pending', syncError: null });
    expect(delays).toEqual([15_000, 30_000, 60_000]);
  });

  it('5xx: stays pending and that event waits before it’s tried again', async () => {
    const { queue, transport, delays, state } = setup();
    const event = addPending();
    transport.replies.push(status(503, 'Backend Error'));

    await queue.run();
    expect(stored(event.id)).toMatchObject({ syncState: 'pending', syncError: null });
    expect(delays.at(-1)).toBe(30_000);

    // Too early: not sent again.
    await queue.run();
    expect(transport.sent).toHaveLength(1);

    state.now = new Date(NOW.getTime() + 30_000);
    transport.replies.push(ok({ id: 'g1', etag: '"e1"' }));
    await queue.run();
    expect(stored(event.id).syncState).toBe('synced');
  });

  it('412 on update, Google’s change is newer: Google’s version is kept, AwakeN’s is noted', async () => {
    const { queue, transport } = setup();
    const event = addSynced();
    updateEvent(db, event.id, { ...lecture, title: 'Mine' }, NOW, true);
    transport.replies.push(status(412, 'Precondition Failed'));
    transport.replies.push(ok(googleEvent({ summary: 'Theirs', updated: '2026-11-22T10:01:00.000Z' })));

    await queue.run();

    expect(transport.sent.map((r) => r.method)).toEqual(['PATCH', 'GET']);
    expect(stored(event.id)).toMatchObject({ title: 'Theirs', syncState: 'synced', googleEtag: '"e2"' });
    expect(stored(event.id).syncError).toContain('Google Calendar’s version was newer');
    expect(stored(event.id).syncError).toContain('“Mine”');
    expect(queue.getStatus()).toMatchObject({ pending: 0, failed: 0, conflicts: 1 });
    expect(listFailed(db)).toEqual([expect.objectContaining({ id: event.id, title: 'Theirs', conflict: true })]);
  });

  it('412 on update, AwakeN’s change is newer: sent again against Google’s new etag, Google’s noted', async () => {
    const { queue, transport } = setup();
    const event = addSynced();
    updateEvent(db, event.id, { ...lecture, title: 'Mine' }, NOW, true);
    transport.replies.push(status(412));
    transport.replies.push(ok(googleEvent({ summary: 'Theirs', updated: '2026-11-22T09:00:00.000Z' })));
    transport.replies.push(ok({ id: 'g1', etag: '"e3"' }));

    await queue.run();

    expect(transport.sent.map((r) => r.method)).toEqual(['PATCH', 'GET', 'PATCH']);
    expect(transport.sent[2]).toMatchObject({ headers: { 'If-Match': '"e2"' }, data: { summary: 'Mine' } });
    expect(stored(event.id)).toMatchObject({ title: 'Mine', syncState: 'synced', googleEtag: '"e3"' });
    expect(stored(event.id).syncError).toContain('Google’s version was: “Theirs”');
  });

  it('412 but Google still has the etag we sent: marked error, no loop', async () => {
    const { queue, transport } = setup();
    const event = addSynced();
    updateEvent(db, event.id, { ...lecture, title: 'Mine' }, NOW, true);
    transport.replies.push(status(412), ok(googleEvent({ etag: '"e1"' })));
    await queue.run();
    expect(stored(event.id)).toMatchObject({ syncState: 'error', syncError: CHANGED_IN_GOOGLE, title: 'Mine' });
  });

  it('412 on delete, Google’s change is newer: the event comes back here, with a note', async () => {
    const { queue, transport } = setup();
    const event = addSynced();
    deleteEvent(db, event.id, NOW, true);
    transport.replies.push(status(412), ok(googleEvent({ summary: 'Theirs', updated: '2026-11-22T10:01:00.000Z' })));
    await queue.run();
    expect(stored(event.id)).toMatchObject({ title: 'Theirs', deletedAt: null, syncState: 'synced' });
    expect(stored(event.id).syncError).toContain('AwakeN’s version was: deleted');
  });

  it('412 on delete, the delete is newer: deleted in Google against the new etag', async () => {
    const { queue, transport } = setup();
    const event = addSynced();
    deleteEvent(db, event.id, NOW, true);
    transport.replies.push(status(412), ok(googleEvent({ updated: '2026-11-22T09:00:00.000Z' })), ok('', 204));
    await queue.run();
    expect(transport.sent[2]).toMatchObject({ method: 'DELETE', headers: { 'If-Match': '"e2"' } });
    expect(stored(event.id)).toMatchObject({ syncState: 'synced', deletedAt: NOW.toISOString() });
  });

  it('a Phase 6 “changed in Google” failure: Retry now resolves it with the conflict rule', async () => {
    const { queue, transport } = setup();
    const event = addSynced();
    updateEvent(db, event.id, { ...lecture, title: 'Mine' }, NOW, true);
    db.prepare(`UPDATE events SET syncState = 'error', syncError = ? WHERE id = ?`).run(CHANGED_IN_GOOGLE, event.id);

    transport.replies.push(status(412), ok(googleEvent({ summary: 'Theirs', updated: '2026-11-22T10:01:00.000Z' })));
    queue.retry(event.id);
    await queue.run();

    expect(stored(event.id)).toMatchObject({ title: 'Theirs', syncState: 'synced' });
    expect(queue.getStatus()).toMatchObject({ failed: 0, conflicts: 1 });
  });

  it('401: refreshes the token once and sends again', async () => {
    const { queue, transport } = setup();
    const event = addPending();
    transport.replies.push(status(401, 'Invalid Credentials'), ok({ id: 'g1', etag: '"e1"' }));

    await queue.run();

    expect(transport.refreshCalls).toBe(1);
    expect(transport.sent).toHaveLength(2);
    expect(stored(event.id).syncState).toBe('synced');
    expect(transport.rejected).toBe(false);
  });

  it('401 again after the refresh: needs reconnect, and the change keeps waiting', async () => {
    const { queue, transport } = setup();
    const event = addPending();
    transport.replies.push(status(401), status(401));

    await queue.run();

    expect(transport.refreshCalls).toBe(1);
    expect(transport.rejected).toBe(true);
    expect(stored(event.id)).toMatchObject({ syncState: 'pending', syncError: null });
  });

  it('401 and Google refuses the refresh: stops without marking anything failed', async () => {
    const { queue, transport } = setup();
    addPending();
    addPending({ ...lecture, title: 'Second' });
    transport.replies.push(status(401));
    transport.refreshes.push('signed-out');

    await queue.run();

    expect(transport.sent).toHaveLength(1);
    expect(queue.getStatus()).toMatchObject({ pending: 2, failed: 0 });
  });

  it('other 4xx: marked error with Google’s message, and the rest still go', async () => {
    const { queue, transport } = setup();
    const bad = addPending();
    const good = addPending({ ...lecture, title: 'Second' });
    const answer = (request: CalendarRequest) =>
      (request.data as { summary: string }).summary === 'Second'
        ? ok({ id: 'g2', etag: '"e1"' })
        : status(400, 'Invalid start time.');
    transport.replies.push(answer, answer);

    await queue.run();

    expect(stored(bad.id)).toMatchObject({ syncState: 'error', syncError: 'Google said: Invalid start time.' });
    expect(stored(good.id).syncState).toBe('synced');
  });

  it('retry: a failed event goes back in the queue and syncs', async () => {
    const { queue, transport } = setup();
    const event = addPending();
    transport.replies.push(status(400, 'Invalid start time.'));
    await queue.run();
    expect(stored(event.id).syncState).toBe('error');

    transport.replies.push(ok({ id: 'g1', etag: '"e1"' }));
    queue.retry(event.id);
    await queue.run();
    expect(stored(event.id)).toMatchObject({ syncState: 'synced', syncError: null });
  });

  it('an edit while the insert is out: the ID is kept and it stays pending for a patch', async () => {
    const { queue, transport } = setup();
    const event = addPending();
    transport.replies.push(() => {
      updateEvent(db, event.id, { ...lecture, title: 'Edited meanwhile' }, NOW, true);
      return ok({ id: 'g1', etag: '"e1"' });
    });
    transport.replies.push(ok({ id: 'g1', etag: '"e2"' }));

    queue.kick(); // what main does after the edit: another pass follows
    await queue.run();

    expect(transport.sent.map((r) => r.method)).toEqual(['POST']);
    expect(stored(event.id)).toMatchObject({ syncState: 'pending', googleEventId: 'g1' });
    await queue.run();
    expect(transport.sent[1]).toMatchObject({ method: 'PATCH', data: { summary: 'Edited meanwhile' } });
    expect(stored(event.id).syncState).toBe('synced');
  });

  it('409 on insert (an earlier insert got through): takes over that event and patches it', async () => {
    const { queue, transport } = setup();
    const event = addPending();
    const id = googleIdFor(event.id);
    transport.replies.push(status(409, 'The requested identifier already exists.'));
    transport.replies.push(ok({ id, etag: '"e1"', status: 'confirmed' }));
    transport.replies.push(ok({ id, etag: '"e2"' }));

    await queue.run();

    expect(transport.sent.map((r) => r.method)).toEqual(['POST', 'GET', 'PATCH']);
    expect(transport.sent[2].headers).toEqual({ 'If-Match': '"e1"' });
    expect(stored(event.id)).toMatchObject({ syncState: 'synced', googleEventId: id, googleEtag: '"e2"' });
  });

  it('not connected: nothing is sent and new events stay local', async () => {
    const { queue, transport } = setup({ connection: 'off' });
    const event = createEvent(db, lecture, NOW, false);
    await queue.run();
    expect(transport.sent).toHaveLength(0);
    expect(stored(event.id).syncState).toBe('local');
    expect(queue.getStatus()).toMatchObject({ connection: 'off', pending: 0, localOnly: 1 });
  });

  it('upload offer: counts local-only events and queues them on Upload', async () => {
    const { queue, transport } = setup();
    createEvent(db, lecture, NOW, false);
    createEvent(db, { ...lecture, title: 'Second' }, NOW, false);

    queue.offerUpload();
    expect(queue.getStatus().uploadOffer).toBe(2);

    queue.answerUpload(true);
    expect(queue.getStatus()).toMatchObject({ uploadOffer: null, pending: 2, localOnly: 0 });
    transport.replies.push(ok({ id: 'g1', etag: '"e"' }), ok({ id: 'g2', etag: '"e"' }));
    await queue.run();
    expect(queue.getStatus()).toMatchObject({ pending: 0, failed: 0 });
  });

  it('upload offer: Not now leaves them local', () => {
    const { queue } = setup();
    createEvent(db, lecture, NOW, false);
    queue.offerUpload();
    queue.answerUpload(false);
    expect(queue.getStatus()).toMatchObject({ uploadOffer: null, pending: 0, localOnly: 1 });
  });

  it('completing a task only changes it locally (for now)', () => {
    const { queue } = setup();
    const task = addSynced();
    db.prepare(`UPDATE events SET kind = 'task' WHERE id = ?`).run(task.id);
    expect(toggleTaskDone(db, task.id, undefined, NOW)).toBe(true);
    expect(stored(task.id).syncState).toBe('synced');
    expect(queue.getStatus().pending).toBe(0);
  });
});

/** All local events Google sent, live ones only, by title. */
const liveTitles = () =>
  (db.prepare('SELECT title FROM events WHERE deletedAt IS NULL ORDER BY title').all() as { title: string }[]).map(
    (r) => r.title,
  );

describe('SyncQueue: pull', () => {
  it('first sync: everything from a year ago on, no sync token; the next token is stored', async () => {
    const { queue, transport } = setup();
    transport.replies.push(page([googleEvent({ id: 'n1', summary: 'Made on my phone' })], { nextSyncToken: 't1' }));

    await queue.syncNow();

    const query = params(transport.sent[0]);
    expect(transport.sent[0].method).toBe('GET');
    expect(query.get('timeMin')).toBe(new Date(NOW.getTime() - FULL_SYNC_DAYS * 86_400_000).toISOString());
    expect(query.get('syncToken')).toBeNull();
    expect(query.get('showDeleted')).toBe('true');
    expect(query.get('singleEvents')).toBe('false');
    expect(getSyncToken(db)).toBe('t1');
    expect(liveTitles()).toEqual(['Made on my phone']);
    const imported = db.prepare(`SELECT * FROM events WHERE googleEventId = 'n1'`).get() as { syncState: string; googleEtag: string };
    expect(imported).toMatchObject({ syncState: 'synced', googleEtag: '"e2"' });
    expect(queue.getStatus()).toMatchObject({ lastPulledAt: NOW.toISOString(), pullError: null, syncing: false });
  });

  it('later syncs: only the sync token (never timeMin), every page, the new token after the last one', async () => {
    const { queue, transport } = setup();
    setSyncToken(db, 't1');
    transport.replies.push(page([googleEvent({ id: 'a1', summary: 'A' })], { nextPageToken: 'p2' }));
    transport.replies.push(page([googleEvent({ id: 'b1', summary: 'B' })], { nextSyncToken: 't2' }));

    await queue.syncNow();

    expect(params(transport.sent[0]).get('syncToken')).toBe('t1');
    expect(params(transport.sent[0]).get('timeMin')).toBeNull();
    expect(params(transport.sent[1]).get('pageToken')).toBe('p2');
    expect(params(transport.sent[1]).get('syncToken')).toBe('t1');
    expect(getSyncToken(db)).toBe('t2');
    expect(liveTitles()).toEqual(['A', 'B']);
  });

  it('410 Gone: the token is dropped and a full sync runs; local events are kept', async () => {
    const { queue, transport } = setup();
    const event = addSynced();
    setSyncToken(db, 'expired');
    transport.replies.push(status(410, 'Sync token is no longer valid'));
    transport.replies.push(page([googleEvent({ etag: '"e1"' })], { nextSyncToken: 't9' }));

    await queue.syncNow();

    expect(params(transport.sent[1]).get('syncToken')).toBeNull();
    expect(params(transport.sent[1]).get('timeMin')).not.toBeNull();
    expect(getSyncToken(db)).toBe('t9');
    expect(stored(event.id)).toMatchObject({ deletedAt: null, syncState: 'synced' });
  });

  it('changed in Google, not here: the local copy takes Google’s version', async () => {
    const { queue, transport } = setup();
    const event = addSynced();
    transport.replies.push(page([googleEvent({ summary: 'Moved on my phone', reminders: { useDefault: true } })]));
    await queue.syncNow();
    expect(stored(event.id)).toMatchObject({
      title: 'Moved on my phone',
      syncState: 'synced',
      googleEtag: '"e2"',
      reminderMinutes: null,
      syncError: null,
    });
  });

  it('our own push coming back (same etag): nothing changes', async () => {
    const { queue, transport } = setup();
    const event = addSynced();
    transport.replies.push(page([googleEvent({ etag: '"e1"', summary: 'Stale' })]));
    await queue.syncNow();
    expect(stored(event.id).title).toBe('Algorithms lecture');
  });

  it('pull first, then push, in one pass', async () => {
    const { queue, transport } = setup();
    addPending();
    transport.replies.push(page([]), ok({ id: 'x', etag: '"e1"' }));
    await queue.syncNow();
    expect(transport.sent.map((r) => r.method)).toEqual(['GET', 'POST']);
  });

  it('an insert whose reply was lost: matched by AwakeN’s own ID, no duplicate, then patched', async () => {
    const { queue, transport } = setup();
    const event = addPending();
    const id = googleIdFor(event.id);
    transport.replies.push(page([googleEvent({ id, etag: '"e1"' })]), ok({ id, etag: '"e2"' }));
    await queue.syncNow();
    expect(liveTitles()).toEqual(['Algorithms lecture']);
    expect(transport.sent[1]).toMatchObject({ method: 'PATCH', headers: { 'If-Match': '"e1"' } });
    expect(stored(event.id)).toMatchObject({ googleEventId: id, syncState: 'synced' });
  });

  describe('deleted in Google (cancelled)', () => {
    it('not changed here: soft-deleted here too', async () => {
      const { queue, transport } = setup();
      const event = addSynced();
      transport.replies.push(page([{ id: 'g1', status: 'cancelled', etag: '"e2"' }]));
      await queue.syncNow();
      expect(stored(event.id)).toMatchObject({ syncState: 'synced', deletedAt: NOW.toISOString() });
      expect(() => getEvent(db, event.id)).toThrow();
    });

    it('edited here: marked failed with the edit kept; Retry puts it back in Google', async () => {
      const { queue, transport } = setup();
      const event = addSynced();
      updateEvent(db, event.id, { ...lecture, title: 'Mine' }, NOW, true);
      transport.replies.push(page([{ id: 'g1', status: 'cancelled', etag: '"e2"' }]));
      await queue.syncNow();
      expect(stored(event.id)).toMatchObject({
        title: 'Mine',
        deletedAt: null,
        syncState: 'error',
        syncError: DELETED_IN_GOOGLE_EDITED_HERE,
      });

      transport.replies.push(ok({ id: 'g1', etag: '"e3"' }));
      queue.retry(event.id);
      await queue.run();
      expect(transport.sent[1]).toMatchObject({
        method: 'PATCH',
        headers: { 'If-Match': '"e2"' },
        data: { status: 'confirmed', summary: 'Mine' },
      });
      expect(stored(event.id).syncState).toBe('synced');
    });

    it('deleted here too: nothing left to do', async () => {
      const { queue, transport } = setup();
      const event = addSynced();
      deleteEvent(db, event.id, NOW, true);
      transport.replies.push(page([{ id: 'g1', status: 'cancelled', etag: '"e2"' }]));
      await queue.syncNow();
      expect(transport.sent).toHaveLength(1);
      expect(stored(event.id)).toMatchObject({ syncState: 'synced', deletedAt: NOW.toISOString() });
    });

    it('never in AwakeN: ignored', async () => {
      const { queue, transport } = setup();
      transport.replies.push(page([{ id: 'zz', status: 'cancelled' }]));
      await queue.syncNow();
      expect(db.prepare('SELECT COUNT(*) AS n FROM events').get()).toEqual({ n: 0 });
    });
  });

  describe('changed in both places (pending here, a new etag in Google)', () => {
    it('Google newer: Google’s version wins, the note keeps AwakeN’s', async () => {
      const { queue, transport } = setup();
      const event = addSynced();
      updateEvent(db, event.id, { ...lecture, title: 'Mine' }, NOW, true);
      transport.replies.push(page([googleEvent({ summary: 'Theirs', updated: '2026-11-22T10:30:00.000Z' })]));

      await queue.syncNow();

      expect(transport.sent).toHaveLength(1); // nothing left to push
      expect(stored(event.id)).toMatchObject({ title: 'Theirs', syncState: 'synced' });
      // The date in the note is local time, so only the title is checked here.
      expect(stored(event.id).syncError).toContain('AwakeN’s version was: “Mine”, ');
    });

    it('AwakeN newer: AwakeN’s version is pushed with Google’s etag, the note keeps Google’s', async () => {
      const { queue, transport } = setup();
      const event = addSynced();
      updateEvent(db, event.id, { ...lecture, title: 'Mine' }, NOW, true);
      transport.replies.push(page([googleEvent({ summary: 'Theirs', updated: '2026-11-22T09:30:00.000Z' })]));
      transport.replies.push(ok({ id: 'g1', etag: '"e3"' }));

      await queue.syncNow();

      expect(transport.sent[1]).toMatchObject({ method: 'PATCH', headers: { 'If-Match': '"e2"' }, data: { summary: 'Mine' } });
      expect(stored(event.id)).toMatchObject({ title: 'Mine', syncState: 'synced', googleEtag: '"e3"' });
      expect(stored(event.id).syncError).toContain('Google’s version was: “Theirs”');
      expect(queue.getStatus().conflicts).toBe(1);
    });

    it('a note stays through later edits and syncs until it’s dismissed', async () => {
      const { queue, transport } = setup();
      const event = addSynced();
      updateEvent(db, event.id, { ...lecture, title: 'Mine' }, NOW, true);
      transport.replies.push(page([googleEvent({ summary: 'Theirs', updated: '2026-11-22T10:30:00.000Z' })]));
      await queue.syncNow();

      updateEvent(db, event.id, { ...lecture, title: 'Mine again' }, NOW, true);
      transport.replies.push(ok({ id: 'g1', etag: '"e3"' }));
      await queue.run();
      expect(stored(event.id).syncError).toContain('“Mine”');

      dismissNote(db, event.id);
      expect(queue.getStatus().conflicts).toBe(0);
    });
  });

  it('invitations: imported read-only, refused for editing, never pushed', async () => {
    const { queue, transport } = setup();
    transport.replies.push(page([googleEvent({ id: 'inv', summary: 'Team sync', organizer: { email: 'boss@example.com' } })]));
    await queue.syncNow();

    const row = db.prepare(`SELECT id FROM events WHERE googleEventId = 'inv'`).get() as { id: string };
    expect(getEvent(db, row.id)).toMatchObject({ readOnly: true, syncState: 'synced' });
    expect(() => updateEvent(db, row.id, lecture, NOW, true)).toThrow(READ_ONLY_MESSAGE);
    expect(() => deleteEvent(db, row.id, NOW, true)).toThrow(READ_ONLY_MESSAGE);
    expect(listPending(db)).toHaveLength(0);
  });

  it('tasks come back as tasks', async () => {
    const { queue, transport } = setup();
    transport.replies.push(
      page([googleEvent({ id: 't1', summary: 'Lab report', extendedProperties: { private: { awakenKind: 'task' } } })]),
    );
    await queue.syncNow();
    expect(db.prepare(`SELECT kind FROM events WHERE googleEventId = 't1'`).get()).toEqual({ kind: 'task' });
  });

  it('one changed or cancelled occurrence of a repeating event is not imported (yet)', async () => {
    const { queue, transport } = setup();
    transport.replies.push(
      page([
        googleEvent({ id: 'r1_20261124', recurringEventId: 'r1', originalStartTime: { dateTime: lecture.startAt } }),
        { id: 'r1_20261125', status: 'cancelled', recurringEventId: 'r1' },
      ]),
    );
    await queue.syncNow();
    expect(db.prepare('SELECT COUNT(*) AS n FROM events').get()).toEqual({ n: 0 });
  });

  it('offline during the pull: nothing is pushed, and the next pass pulls again', async () => {
    const { queue, transport } = setup();
    addPending();
    transport.replies.push(OFFLINE);
    await queue.syncNow();
    expect(queue.getStatus().offline).toBe(true);
    expect(transport.sent).toHaveLength(1);

    transport.replies.push(page([]), ok({ id: 'x', etag: '"e1"' }));
    await queue.run();
    expect(transport.sent.map((r) => r.method)).toEqual(['GET', 'GET', 'POST']);
  });

  it('Google refuses the pull: the error is shown, and pushes still go', async () => {
    const { queue, transport } = setup();
    addPending();
    transport.replies.push(status(400, 'Invalid sync token value.'), ok({ id: 'x', etag: '"e1"' }));
    await queue.syncNow();
    expect(queue.getStatus()).toMatchObject({ pullError: 'Google said: Invalid sync token value.', pending: 0 });
  });

  it('schedule: pulls at start, then on a 2-minute tick only once 10 minutes have passed', async () => {
    const { queue, transport, scheduled, state } = setup();
    transport.replies.push(page([]));
    queue.start();
    await queue.run();
    expect(transport.sent).toHaveLength(1);

    const tick = () => scheduled.filter((s) => s.ms === PUSH_EVERY_MS).at(-1)!.callback();
    state.now = new Date(NOW.getTime() + PUSH_EVERY_MS);
    tick();
    await queue.run();
    expect(transport.sent).toHaveLength(1);

    state.now = new Date(NOW.getTime() + PULL_EVERY_MS);
    transport.replies.push(page([]));
    tick();
    await queue.run();
    expect(transport.sent).toHaveLength(2);
    queue.stop();
  });
});

describe('account switch', () => {
  /** Wired the way main/index.ts does it. */
  function setupAccounts(connectedEmail: string) {
    const accountChange = () => accountChangeFor(db, connectedEmail);
    return setup({
      overrides: { connection: () => (accountChange() ? 'account-changed' : 'on'), accountChange },
    });
  }

  it('first connection: the account becomes the linked one', () => {
    linkIfSafe(db, 'me@example.com');
    expect(getLinkedEmail(db)).toBe('me@example.com');
    expect(accountChangeFor(db, 'ME@example.com')).toBeNull();
  });

  it('a different account while events point at the old one: paused, nothing is sent', async () => {
    setLinkedEmail(db, 'old@example.com');
    const event = addSynced();
    updateEvent(db, event.id, { ...lecture, title: 'Mine' }, NOW, true);
    linkIfSafe(db, 'new@example.com'); // what google:connect does: not safe, so it waits

    const { queue, transport } = setupAccounts('new@example.com');
    await queue.syncNow();

    expect(transport.sent).toHaveLength(0);
    expect(getLinkedEmail(db)).toBe('old@example.com');
    expect(queue.getStatus()).toMatchObject({
      connection: 'account-changed',
      accountChange: { linked: 'old@example.com', connected: 'new@example.com' },
    });
  });

  it('Unlink all events: local only, nothing deleted, then a fresh sync with the new account', async () => {
    setLinkedEmail(db, 'old@example.com');
    setSyncToken(db, 'old-token');
    const event = addSynced();
    const deleted = addSynced2();
    const { queue, transport } = setupAccounts('new@example.com');

    queue.unlinkAccount('new@example.com');

    expect(stored(event.id)).toMatchObject({ googleEventId: null, googleEtag: null, syncState: 'local', deletedAt: null });
    expect(stored(deleted.id)).toMatchObject({ googleEventId: null, syncState: 'local' });
    expect(getLinkedEmail(db)).toBe('new@example.com');
    expect(getSyncToken(db)).toBeNull();
    expect(queue.getStatus()).toMatchObject({ connection: 'on', uploadOffer: 1, localOnly: 1 });

    transport.replies.push(page([]));
    await queue.run();
    expect(params(transport.sent[0]).get('timeMin')).not.toBeNull(); // a full sync
    expect(transport.sent).toHaveLength(1); // the old IDs went nowhere
  });

  it('a different account but no event points at the old one: just links the new one', () => {
    setLinkedEmail(db, 'old@example.com');
    createEvent(db, lecture, NOW, false);
    linkIfSafe(db, 'new@example.com');
    expect(getLinkedEmail(db)).toBe('new@example.com');
    expect(accountChangeFor(db, 'new@example.com')).toBeNull();
  });
});

/** A second synced event (ID g2), deleted in both places already. */
function addSynced2() {
  const event = addPending({ ...lecture, title: 'Old' });
  db.prepare(
    `UPDATE events SET syncState = 'synced', googleEventId = 'g2', googleEtag = '"e1"', deletedAt = ? WHERE id = ?`,
  ).run(NOW.toISOString(), event.id);
  return event;
}
