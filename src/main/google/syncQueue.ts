import type Database from 'better-sqlite3';
import { dayOf, occurrencesInRange, seriesDaySpan } from '../../core/calendar';
import type { SyncStatus } from '../../shared/ipc';
import {
  adoptGoogleEvent,
  countLocalOnly,
  countSyncStates,
  getLastPullAt,
  getLastSyncAt,
  getPushItem,
  listPending,
  markFailed,
  markLocalOnly,
  markPushed,
  markSettled,
  queueLocalOnly,
  requeueOwnDays,
  retryFailed,
  setLastSyncAt,
  setLinkedEmail,
  softDeleteFromGoogle,
  unlinkAll,
  type PushItem,
} from '../db/repositories/eventSync';
import { isTickOnly, queueTicks } from '../db/repositories/events';
import { applyRemote, DAY_NO_LONGER_REPEATS } from './applyRemote';
import {
  EVENTS_URL,
  eventUrl,
  googleErrorMessage,
  googleErrorReason,
  type CalendarReply,
  type CalendarRequest,
  type CalendarTransport,
} from './calendarApi';
import {
  contentOf,
  contentOfEvent,
  DELETED_CONTENT,
  GOOGLE_TIME_ZONE,
  googleIdFor,
  instanceIdFor,
  toGoogleDayPatch,
  toGoogleInsert,
  toGooglePatch,
  type GoogleEventResource,
} from './eventMapping';
import { pullChanges } from './pullSync';

/** A pass runs this often even when nothing happened, to pick up anything that's waiting. */
export const PUSH_EVERY_MS = 2 * 60_000;
/** Changes are fetched from Google this often (and at start-up, on wake, and on "Sync now"). */
export const PULL_EVERY_MS = 10 * 60_000;
/** After a change, wait this long so a quick series of edits goes as one pass. */
const KICK_DELAY_MS = 300;
/** No network: try again after 15 s, 30 s, 1 min, then every 2 min. */
const OFFLINE_RETRY_MS = [15_000, 30_000, 60_000, 120_000];
/** Google had a problem with one event (5xx, rate limit): 30 s, doubling, at most 30 min. */
const SERVER_RETRY_FIRST_MS = 30_000;
const SERVER_RETRY_MAX_MS = 30 * 60_000;
const MAX_ERROR_LENGTH = 300;
const RATE_LIMIT_REASONS = new Set(['rateLimitExceeded', 'userRateLimitExceeded']);

export const CHANGED_IN_GOOGLE =
  'Changed in Google Calendar since AwakeN last synced it, so AwakeN didn’t overwrite it.';
export const MISSING_IN_GOOGLE = 'Not found in Google Calendar. It may have been deleted there.';
const DELETED_IN_GOOGLE = 'Deleted in Google Calendar, so AwakeN didn’t put it back.';

/**
 * How one event's push went. 'later': Google had a temporary problem with it. 'waiting': a
 * one-day change whose series has to reach Google first.
 */
type Outcome = 'done' | 'later' | 'waiting' | 'offline' | 'signed-out';

export interface Timers {
  set(callback: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const realTimers: Timers = {
  set: (callback, ms) => setTimeout(callback, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export interface SyncQueueOptions {
  db: Database.Database;
  transport: CalendarTransport;
  /** 'on' only when Google is connected (and it's the linked account); nothing is sent otherwise. */
  connection(): SyncStatus['connection'];
  /** The two accounts, while connection() is 'account-changed'. */
  accountChange?(): SyncStatus['accountChange'];
  /** Electron's net.isOnline(). When false, a pass doesn't even try. */
  isOnline(): boolean;
  /** See SyncStatus.eventsVersion. */
  eventsVersion?(): number;
  /** Called whenever the status or an event's sync state may have changed. */
  onStatus?(status: SyncStatus): void;
  now?(): Date;
  timeZone?: string;
  timers?: Timers;
}

/**
 * Syncs the primary Google calendar both ways, one pass at a time: first it fetches what changed
 * in Google (when a pull is due), then it sends local changes ('pending' events) one by one,
 * oldest first.
 *
 * A pull is due at start-up, every 10 minutes, on wake and on "Sync now". Pushes run right after
 * a change (kick), every 2 minutes, and on a retry timer after a failure.
 *
 * The database is the queue: an event is 'pending' until Google has its latest version. So the
 * queue survives restarts, and only the retry timing (backoff) is kept in memory.
 *
 * Nothing here logs event contents or tokens.
 */
export class SyncQueue {
  private running: Promise<void> | null = null;
  private runAgain = false;
  private offline = false;
  private offlineFailures = 0;
  /** Per event: how often Google failed temporarily, and when to try again (ms). */
  private readonly serverRetry = new Map<string, { failures: number; at: number }>();
  private retryTimer: unknown = null;
  private kickTimer: unknown = null;
  private periodTimer: unknown = null;
  private stopped = false;
  private uploadOffer: number | null = null;
  /** The next pass fetches changes from Google first. */
  private pullRequested = false;
  /** When the periodic tick next asks for a pull (ms). */
  private nextPullAt = 0;
  private pullError: string | null = null;
  private passing = false;

  constructor(private readonly options: SyncQueueOptions) {}

  private get db() {
    return this.options.db;
  }

  private get timers() {
    return this.options.timers ?? realTimers;
  }

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }

  /** Pulls and pushes now, then pushes every 2 minutes and pulls every 10. */
  start(): void {
    this.stopped = false;
    this.nextPullAt = 0;
    const tick = () => {
      if (this.stopped) return;
      if (this.now().getTime() >= this.nextPullAt) this.pullRequested = true;
      void this.run();
      this.periodTimer = this.timers.set(tick, PUSH_EVERY_MS);
    };
    tick();
  }

  stop(): void {
    this.stopped = true;
    for (const timer of [this.periodTimer, this.retryTimer, this.kickTimer]) {
      if (timer !== null) this.timers.clear(timer);
    }
    this.periodTimer = this.retryTimer = this.kickTimer = null;
  }

  /** A local change was saved: push soon. */
  kick(): void {
    this.emit();
    if (this.kickTimer !== null) this.timers.clear(this.kickTimer);
    this.kickTimer = this.timers.set(() => {
      this.kickTimer = null;
      void this.run();
    }, KICK_DELAY_MS);
  }

  /** "Sync now", waking up: fetch from Google, then send. Resolves when done. */
  syncNow(): Promise<void> {
    this.pullRequested = true;
    return this.run();
  }

  /** One pass (a pull first, if due). If one is already running, another follows it. */
  run(): Promise<void> {
    if (this.running) {
      this.runAgain = true;
      return this.running;
    }
    // Set before the pass starts: its first status update (synchronous) already says "syncing".
    this.passing = true;
    const running = (async () => {
      try {
        do {
          this.runAgain = false;
          await this.pass();
        } while (this.runAgain);
      } catch (error) {
        // A database error, say. The next pass may work; never log what the event contained.
        console.error('Sync failed:', error instanceof Error ? error.name : 'unknown error');
      } finally {
        this.running = null;
        this.passing = false;
        this.emit();
      }
    })();
    this.running = running;
    return running;
  }

  getStatus(): SyncStatus {
    const connection = this.options.connection();
    return {
      connection,
      ...countSyncStates(this.db),
      lastSyncedAt: getLastSyncAt(this.db),
      lastPulledAt: getLastPullAt(this.db),
      pullError: connection === 'on' ? this.pullError : null,
      syncing: this.passing,
      offline: connection === 'on' && this.offline,
      uploadOffer: connection === 'on' || connection === 'needs-reconnect' ? this.uploadOffer : null,
      localOnly: countLocalOnly(this.db),
      eventsVersion: this.options.eventsVersion?.() ?? 0,
      accountChange: connection === 'account-changed' ? (this.options.accountChange?.() ?? null) : null,
    };
  }

  /** Sends the current status to the window (after a change made outside the queue). */
  notify(): void {
    this.emit();
  }

  /** Google was connected or disconnected, or its sign-in expired or came back. */
  connectionChanged(): void {
    if (this.options.connection() === 'on') {
      this.pullRequested = true;
      this.kick();
    } else {
      if (this.options.connection() === 'off') this.uploadOffer = null;
      this.emit();
    }
  }

  /** Just connected: ask once whether to upload the events that are only in AwakeN. */
  offerUpload(): void {
    const count = countLocalOnly(this.db);
    this.uploadOffer = count > 0 ? count : null;
    this.emit();
  }

  answerUpload(upload: boolean): void {
    this.uploadOffer = null;
    if (upload) queueLocalOnly(this.db);
    this.kick();
  }

  /** Settings: upload every local-only event now. */
  uploadLocal(): number {
    const count = queueLocalOnly(this.db);
    this.uploadOffer = null;
    this.kick();
    return count;
  }

  /**
   * "Unlink all events" after a different account was connected: every event becomes local only,
   * this account becomes the linked one and syncs from scratch. Then the usual upload offer.
   */
  unlinkAccount(email: string): void {
    unlinkAll(this.db);
    setLinkedEmail(this.db, email, this.now());
    this.serverRetry.clear();
    this.pullError = null;
    this.offerUpload();
    this.pullRequested = true;
    this.kick();
  }

  /** "Retry" on a failed event: back in the queue, tried straight away. */
  retry(id: string): void {
    retryFailed(this.db, id);
    this.serverRetry.delete(id);
    this.emit();
    void this.run();
  }

  private emit(): void {
    this.options.onStatus?.(this.getStatus());
  }

  private async pass(): Promise<void> {
    // 'account-changed' stops here too: old Google IDs never go to the new account.
    if (this.options.connection() !== 'on') return;
    if (!this.options.isOnline()) {
      this.wentOffline();
      return;
    }

    // Before the pull, so ticks Google hasn't seen count as changes made here.
    queueTicks(this.db);
    if (this.pullRequested) {
      this.emit();
      const outcome = await pullChanges(this.db, (request) => this.request(request), this.now());
      if (outcome.kind === 'offline') {
        this.wentOffline();
        return;
      }
      if (outcome.kind === 'signed-out') return;
      this.pullRequested = false;
      const now = this.now().getTime();
      if (outcome.kind === 'done') {
        this.pullError = null;
        this.nextPullAt = now + PULL_EVERY_MS;
      } else if (outcome.kind === 'later') {
        // Temporary: the next 2-minute tick tries again.
        this.nextPullAt = now;
      } else {
        this.pullError = outcome.message.slice(0, MAX_ERROR_LENGTH);
        this.nextPullAt = now + PULL_EVERY_MS;
      }
      this.emit();
    }

    // Again: Google may have given a series a new time, which drops its ticked days there.
    queueTicks(this.db);
    let deferred = false;
    for (const { event } of listPending(this.db)) {
      const wait = this.serverRetry.get(event.id);
      if (wait && wait.at > this.now().getTime()) {
        deferred = true;
        continue;
      }
      // Read again: it may have changed (or been retried) while earlier ones were sent.
      const item = getPushItem(this.db, event.id);
      if (!item || item.event.syncState !== 'pending') continue;

      const outcome = await this.pushOne(item);
      if (outcome === 'offline') {
        this.wentOffline();
        return;
      }
      if (outcome === 'signed-out') return;
      if (outcome === 'waiting') continue;
      if (outcome === 'later') {
        deferred = true;
        const failures = (wait?.failures ?? 0) + 1;
        const delay = Math.min(SERVER_RETRY_FIRST_MS * 2 ** (failures - 1), SERVER_RETRY_MAX_MS);
        this.serverRetry.set(event.id, { failures, at: this.now().getTime() + delay });
      } else {
        this.serverRetry.delete(event.id);
      }
      this.emit();
    }

    this.offline = false;
    this.offlineFailures = 0;
    if (deferred) {
      const next = Math.min(...[...this.serverRetry.values()].map((r) => r.at));
      this.retryAfter(Math.max(0, next - this.now().getTime()));
    } else {
      setLastSyncAt(this.db, this.now());
    }
  }

  private wentOffline(): void {
    this.offline = true;
    this.offlineFailures += 1;
    this.retryAfter(OFFLINE_RETRY_MS[Math.min(this.offlineFailures, OFFLINE_RETRY_MS.length) - 1]);
  }

  private retryAfter(ms: number): void {
    if (this.stopped) return;
    if (this.retryTimer !== null) this.timers.clear(this.retryTimer);
    this.retryTimer = this.timers.set(() => {
      this.retryTimer = null;
      void this.run();
    }, ms);
  }

  /** afterConflict: the second try, after a 412 was resolved in our favour. */
  private pushOne(item: PushItem, afterConflict = false): Promise<Outcome> {
    if (item.event.seriesId) return this.pushDay(item);
    if (item.event.deletedAt) return this.pushDelete(item, afterConflict);
    if (!item.event.googleEventId) return this.pushInsert(item);
    return this.pushPatch(item, afterConflict);
  }

  private async pushInsert(item: PushItem): Promise<Outcome> {
    const body = toGoogleInsert({ ...item.event, done: item.done }, this.timeZone);
    const reply = await this.request({ method: 'POST', url: EVENTS_URL, data: body });
    if (reply.kind !== 'response') return reply.kind;
    if (isOk(reply.status)) return this.saved(item, reply.data);
    // Our ID is taken: most likely our own earlier insert, whose reply never arrived.
    if (reply.status === 409) return this.adoptExisting(item, body.id!);
    return this.failed(item, reply);
  }

  private async adoptExisting(item: PushItem, googleEventId: string): Promise<Outcome> {
    const reply = await this.request({ method: 'GET', url: eventUrl(googleEventId) });
    if (reply.kind !== 'response') return reply.kind;
    const existing = reply.data as Partial<GoogleEventResource> | null;
    if (isOk(reply.status) && existing?.status !== 'cancelled' && existing?.id && existing.etag) {
      adoptGoogleEvent(this.db, item.event.id, { googleEventId: existing.id, googleEtag: existing.etag });
      const adopted = getPushItem(this.db, item.event.id);
      // Now patch it, so Google gets this version (the stored etag guards it like any update).
      return adopted?.event.syncState === 'pending' ? this.pushPatch(adopted) : 'done';
    }
    if (isOk(reply.status) || reply.status === 404 || reply.status === 410) {
      markFailed(this.db, item.event.id, item.changeSeq, DELETED_IN_GOOGLE);
      return 'done';
    }
    return this.failed(item, reply);
  }

  private async pushPatch(item: PushItem, afterConflict = false): Promise<Outcome> {
    const { event } = item;
    const reply = await this.request({
      method: 'PATCH',
      url: eventUrl(event.googleEventId!),
      data: toGooglePatch({ ...event, done: item.done }, this.timeZone),
      headers: ifMatch(event.googleEtag),
    });
    if (reply.kind !== 'response') return reply.kind;
    if (isOk(reply.status)) {
      const outcome = this.saved(item, reply.data);
      // Another pass sends the days Google just overwrote.
      if (requeueOwnDays(this.db, event.id) > 0) this.runAgain = true;
      return outcome;
    }
    if (reply.status === 412) {
      return afterConflict ? this.markFailed(item, CHANGED_IN_GOOGLE) : this.resolveConflict(item, event.googleEventId!);
    }
    if (reply.status === 404 || reply.status === 410) return this.markFailed(item, MISSING_IN_GOOGLE);
    return this.failed(item, reply);
  }

  private async pushDelete(item: PushItem, afterConflict = false): Promise<Outcome> {
    const { event } = item;
    // No stored ID: an insert may still have reached Google under our ID, so delete that.
    const googleEventId = event.googleEventId ?? googleIdFor(event.id);
    const reply = await this.request({
      method: 'DELETE',
      url: eventUrl(googleEventId),
      headers: event.googleEventId ? ifMatch(event.googleEtag) : undefined,
    });
    if (reply.kind !== 'response') return reply.kind;
    // 404/410: already gone from Google, which is what we wanted.
    if (isOk(reply.status) || reply.status === 404 || reply.status === 410) return this.deleted(item, googleEventId);
    if (reply.status === 412) {
      return afterConflict ? this.markFailed(item, CHANGED_IN_GOOGLE) : this.resolveConflict(item, googleEventId);
    }
    return this.failed(item, reply);
  }

  /**
   * A changed or deleted day of a series, or one whose change was undone (back to the series).
   * It's read first: its etag changes whenever the series does, so only its content shows whether
   * somebody changed it in Google. And a day the series no longer has must not be patched, since
   * that could bring it back as an event of its own.
   */
  private async pushDay(item: PushItem): Promise<Outcome> {
    const { event } = item;
    const series = getPushItem(this.db, event.seriesId!)?.event;
    if (!series || series.syncState === 'pending' || series.syncState === 'error') return 'waiting';
    if (series.deletedAt) return this.settled(item);
    if (!series.googleEventId) return 'waiting';

    const originalStart = event.originalStart!;
    const planned = { ...series, ...seriesDaySpan(series, originalStart), recurrenceRule: null };
    const undone = Boolean(event.deletedAt);
    const googleEventId = event.googleEventId ?? instanceIdFor(series.googleEventId, originalStart);
    const url = eventUrl(googleEventId);

    const reply = await this.request({ method: 'GET', url });
    if (reply.kind !== 'response') return reply.kind;
    const missing = reply.status === 404 || reply.status === 410;
    if (!missing && !isOk(reply.status)) return this.failed(item, reply);
    const resource = reply.data as GoogleEventResource;
    if (missing || (resource.status === 'cancelled' && !resource.recurringEventId)) {
      if (undone || event.skipped) return this.settled(item);
      if (!isTickOnly(event, series, true)) return this.markFailed(item, DAY_NO_LONGER_REPEATS);
      // Only ticked: the tick stays. If the series has a new time, the next pass sends it there.
      const day = dayOf(originalStart);
      if (occurrencesInRange(series, day, day).some((o) => o.startAt === originalStart)) return this.settled(item);
      softDeleteFromGoogle(this.db, event.id, { googleEventId, googleEtag: null, syncedCopy: null }, this.now());
      this.runAgain = true;
      return 'done';
    }

    const content = contentOf(resource);
    if (item.syncedCopy !== '*' && content !== (item.syncedCopy ?? contentOfEvent(planned))) {
      const result = applyRemote(this.db, resource, this.now());
      if (result !== 'local-won' && result !== 'still-ours') return 'done';
    }

    if (undone && content === contentOfEvent(planned)) return this.settled(item);
    if (event.skipped && !undone) {
      const gone = { googleEventId, googleEtag: resource.etag ?? null, syncedCopy: DELETED_CONTENT };
      if (content !== DELETED_CONTENT) {
        const removal = await this.request({ method: 'DELETE', url, headers: ifMatch(resource.etag) });
        if (removal.kind !== 'response') return removal.kind;
        if (removal.status === 412) return 'later';
        if (!isOk(removal.status) && removal.status !== 404 && removal.status !== 410) return this.failed(item, removal);
      }
      markPushed(this.db, event.id, item.changeSeq, gone);
      return 'done';
    }

    const version = undone ? planned : { ...event, done: item.done };
    if (content === contentOfEvent(version)) return this.saved(item, resource);
    const patch = await this.request({
      method: 'PATCH',
      url,
      data: toGoogleDayPatch(version, this.timeZone),
      headers: ifMatch(resource.etag),
    });
    if (patch.kind !== 'response') return patch.kind;
    if (isOk(patch.status)) return this.saved(item, patch.data);
    // It changed in the moment since it was read: read it again shortly.
    if (patch.status === 412) return 'later';
    return this.failed(item, patch);
  }

  private settled(item: PushItem): Outcome {
    markSettled(this.db, item.event.id, item.changeSeq);
    return 'done';
  }

  private deleted(item: PushItem, googleEventId: string): Outcome {
    if (item.event.googleEventId) {
      markPushed(this.db, item.event.id, item.changeSeq, {
        googleEventId,
        googleEtag: item.event.googleEtag ?? '',
        syncedCopy: DELETED_CONTENT,
      });
    } else {
      markLocalOnly(this.db, item.event.id, item.changeSeq);
    }
    return 'done';
  }

  /**
   * Google refused with 412: it changed there since we last synced. Fetches Google's version and
   * applies the conflict rule (applyRemote). If ours is newer, it's sent once more against the
   * new etag; otherwise Google's version is now the local one, with a note.
   */
  private async resolveConflict(item: PushItem, googleEventId: string): Promise<Outcome> {
    const reply = await this.request({ method: 'GET', url: eventUrl(googleEventId) });
    if (reply.kind !== 'response') return reply.kind;
    if (reply.status === 404 || reply.status === 410) {
      return item.event.deletedAt ? this.deleted(item, googleEventId) : this.markFailed(item, MISSING_IN_GOOGLE);
    }
    if (!isOk(reply.status)) return this.failed(item, reply);

    const result = applyRemote(this.db, reply.data as GoogleEventResource, this.now());
    // Google's version of a series won: fetch what it did to the series' days.
    if (result === 'google-won' && item.event.recurrenceRule) this.pullRequested = this.runAgain = true;
    if (result === 'local-won' || result === 'still-ours') {
      const again = getPushItem(this.db, item.event.id);
      return again?.event.syncState === 'pending' ? this.pushOne(again, true) : 'done';
    }
    // Same etag as before (or nothing usable): don't loop on it, show it.
    if (result === 'unchanged' || result === 'skipped') return this.markFailed(item, CHANGED_IN_GOOGLE);
    return 'done';
  }

  /** A 2xx with the event: store its ID and etag. */
  private saved(item: PushItem, data: unknown): Outcome {
    const resource = data as Partial<GoogleEventResource> | null;
    const googleEventId = resource?.id ?? item.event.googleEventId;
    if (!googleEventId || !resource?.etag) {
      return this.markFailed(item, 'Google’s reply was missing the event’s ID or version.');
    }
    markPushed(this.db, item.event.id, item.changeSeq, {
      googleEventId,
      googleEtag: resource.etag,
      syncedCopy: contentOf({ ...resource, id: googleEventId }),
    });
    return 'done';
  }

  /** Any other status: temporary problems wait and retry, the rest are shown as failed. */
  private failed(item: PushItem, reply: Extract<CalendarReply, { kind: 'response' }>): Outcome {
    const { status, data } = reply;
    const rateLimited = status === 429 || (status === 403 && RATE_LIMIT_REASONS.has(googleErrorReason(data) ?? ''));
    if (status >= 500 || rateLimited) return 'later';
    return this.markFailed(item, `Google said: ${googleErrorMessage(data) ?? `HTTP ${status}`}`);
  }

  private markFailed(item: PushItem, message: string): Outcome {
    markFailed(this.db, item.event.id, item.changeSeq, message.slice(0, MAX_ERROR_LENGTH));
    return 'done';
  }

  /**
   * Sends one request. On 401 the access token is refreshed once and the request sent again;
   * a second 401 means the sign-in no longer works, so Settings asks to reconnect.
   */
  private async request(request: CalendarRequest): Promise<CalendarReply> {
    const { transport } = this.options;
    const reply = await transport.send(request);
    if (reply.kind !== 'response' || reply.status !== 401) return reply;

    const refreshed = await transport.refreshAccess();
    if (refreshed !== 'ok') return { kind: refreshed };
    const again = await transport.send(request);
    if (again.kind === 'response' && again.status === 401) {
      transport.rejectSignIn();
      return { kind: 'signed-out' };
    }
    return again;
  }

  private get timeZone() {
    return this.options.timeZone ?? GOOGLE_TIME_ZONE;
  }
}

const isOk = (status: number) => status >= 200 && status < 300;

/** Only change it in Google if it's still the version we last saw there. */
const ifMatch = (etag: string | null | undefined) => (etag ? { 'If-Match': etag } : undefined);
