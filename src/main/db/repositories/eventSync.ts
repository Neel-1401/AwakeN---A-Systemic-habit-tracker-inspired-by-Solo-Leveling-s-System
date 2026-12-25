import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { CalendarEvent } from '../../../core/types';
import type { FailedSyncItem } from '../../../shared/ipc';
import { prepare } from '../prepare';
import { isTicked, rowToEvent, setTickFromGoogle, type EventRow } from './events';
import { getSetting, setSetting } from './settings';

/**
 * The push queue's view of the events table. None of these touch updatedAt: that's the time of
 * the last change *you* made, which Phase 7 compares with Google's.
 *
 * Every result is written with the changeSeq the request was built from. If the event changed
 * while the request was out, the result no longer describes it, so it stays 'pending' and the
 * newer version is sent next (Google's ID and etag are still kept).
 */

export interface PushItem {
  /** Deleted events included (deletedAt set): their delete still has to reach Google. */
  event: CalendarEvent;
  changeSeq: number;
  /** A ticked task: one-off, or one day of a repeating one. */
  done: boolean;
  /** What Google had when AwakeN last saw it (contentOf), '*' for "whatever it has now", or null: unknown. */
  syncedCopy: string | null;
}

/** Which version of an event Google has: its ID, etag and content. */
export interface GoogleVersion {
  googleEventId: string;
  googleEtag: string | null;
  syncedCopy: string | null;
}

function toItem(db: Database.Database, row: EventRow): PushItem {
  const event = rowToEvent(row);
  return { event, changeSeq: row.changeSeq, done: isTicked(db, event), syncedCopy: row.syncedCopy };
}

const LAST_SYNC_KEY = 'googleLastSyncAt';

/** Repeating events come before their one-day changes, which need the series to be in Google. */
export function listPending(db: Database.Database): PushItem[] {
  return (
    // Invitations are never pushed (they can't become pending; this makes sure).
    prepare(db, `SELECT * FROM events WHERE syncState = 'pending' AND readOnly = 0
                ORDER BY seriesId IS NOT NULL, updatedAt, id`).all() as EventRow[]
  ).map((row) => toItem(db, row));
}

export function getPushItem(db: Database.Database, id: string): PushItem | null {
  const row = prepare(db, 'SELECT * FROM events WHERE id = ?').get(id) as EventRow | undefined;
  return row ? toItem(db, row) : null;
}

/**
 * Google has this version: remember its ID and etag. A pending event's syncError can only be a
 * conflict note (errors are cleared when it goes back to pending), so it's kept.
 */
export function markPushed(
  db: Database.Database,
  id: string,
  changeSeq: number,
  google: GoogleVersion,
): void {
  prepare(
    db,
    `UPDATE events
     SET googleEventId = @googleEventId, googleEtag = @googleEtag, syncedCopy = @syncedCopy,
         syncState = CASE WHEN changeSeq = @changeSeq THEN 'synced' ELSE 'pending' END
     WHERE id = @id AND syncState = 'pending'`,
  ).run({ id, changeSeq, ...google });
}

/**
 * The event already exists in Google under our ID (an earlier insert got there but its reply
 * didn't get back). Takes over its ID and etag and stays 'pending', so it's patched next.
 */
export function adoptGoogleEvent(
  db: Database.Database,
  id: string,
  google: { googleEventId: string; googleEtag: string },
): void {
  prepare(
    db,
    `UPDATE events SET googleEventId = @googleEventId, googleEtag = @googleEtag
     WHERE id = @id AND syncState = 'pending'`,
  ).run({ id, ...google });
}

/** Google's ID, etag and content moved on, but there's nothing in it for the event here. */
export function adoptVersion(db: Database.Database, id: string, google: GoogleVersion): void {
  prepare(
    db,
    `UPDATE events SET googleEventId = @googleEventId, googleEtag = @googleEtag, syncedCopy = @syncedCopy
     WHERE id = @id`,
  ).run({ id, ...google });
}

/** A one-day change with nothing left to send: its series is gone, or that day is already normal. */
export function markSettled(db: Database.Database, id: string, changeSeq: number): void {
  prepare(
    db,
    `UPDATE events SET syncState = 'synced', syncError = NULL
     WHERE id = ? AND changeSeq = ? AND syncState = 'pending'`,
  ).run(id, changeSeq);
}

/**
 * A repeating event was just sent. Google overwrote its changed days' own title, description and
 * reminders with the series', so the days that have their own are queued to be sent again. So are
 * ticked days, since the tick is part of the title there.
 * Returns how many.
 */
export function requeueOwnDays(db: Database.Database, seriesId: string): number {
  return db.transaction(() => {
    prepare(
      db,
      `UPDATE events SET syncedCopy = '*'
       WHERE seriesId = ? AND deletedAt IS NULL AND skipped = 0 AND googleEventId IS NOT NULL`,
    ).run(seriesId);
    const ticked = (
      prepare(
          db,
          `SELECT * FROM events
           WHERE seriesId = ? AND deletedAt IS NULL AND skipped = 0 AND syncState = 'synced' AND readOnly = 0`,
        )
        .all(seriesId) as EventRow[]
    ).filter((row) => toItem(db, row).done);
    for (const row of ticked) resendDay(db, row.id);
    const own = prepare(
        db,
        `UPDATE events SET syncState = 'pending', changeSeq = changeSeq + 1
         WHERE seriesId = @seriesId AND deletedAt IS NULL AND skipped = 0 AND syncState = 'synced' AND readOnly = 0
           AND EXISTS (
             SELECT 1 FROM events series
             WHERE series.id = @seriesId
               AND (series.title != events.title OR series.description IS NOT events.description
                 OR series.kind != events.kind OR series.reminderMinutes != events.reminderMinutes)
           )`,
      )
      .run({ seriesId }).changes;
    return ticked.length + own;
  })();
}

/**
 * Google's version of a series replaced an edit here that had reset its one-day changes, so the
 * reset is off: the changes come back.
 */
export function reviveResetDays(db: Database.Database, seriesId: string): void {
  prepare(
    db,
    `UPDATE events SET deletedAt = NULL, changeSeq = changeSeq + 1
     WHERE seriesId = ? AND deletedAt IS NOT NULL AND syncState = 'pending'`,
  ).run(seriesId);
}

/** Whether a day of this series was changed here and Google doesn't have that change yet. */
export function hasUnsentDays(db: Database.Database, seriesId: string): boolean {
  return Boolean(
    prepare(
        db,
        `SELECT 1 FROM events
         WHERE seriesId = ? AND deletedAt IS NULL AND skipped = 0 AND syncState IN ('pending', 'error')`,
      )
      .get(seriesId),
  );
}

/** The row for one day of a series, undone changes included. */
export function findDayRow(db: Database.Database, seriesId: string, originalStart: string): PushItem | null {
  const row = prepare(db, 'SELECT * FROM events WHERE seriesId = ? AND originalStart = ?')
    .get(seriesId, originalStart) as EventRow | undefined;
  return row ? toItem(db, row) : null;
}

/** A deleted event that never reached Google: nothing to do there. */
export function markLocalOnly(db: Database.Database, id: string, changeSeq: number): void {
  prepare(
    db,
    `UPDATE events SET syncState = 'local', syncError = NULL
     WHERE id = ? AND changeSeq = ? AND syncState = 'pending'`,
  ).run(id, changeSeq);
}

/** Google refused this version. Shown with a warning icon until a retry or a new edit. */
export function markFailed(db: Database.Database, id: string, changeSeq: number, message: string): void {
  prepare(
    db,
    `UPDATE events
     SET syncState = CASE WHEN changeSeq = @changeSeq THEN 'error' ELSE 'pending' END,
         syncError = CASE WHEN changeSeq = @changeSeq THEN @message ELSE NULL END
     WHERE id = @id AND syncState = 'pending'`,
  ).run({ id, changeSeq, message });
}

/**
 * pending includes deletes waiting to reach Google; failed includes deletes Google refused;
 * conflicts are events with a conflict note (syncError while not failed).
 */
export function countSyncStates(db: Database.Database): { pending: number; failed: number; conflicts: number } {
  const row = prepare(
      db,
      `SELECT
         COUNT(CASE WHEN syncState = 'pending' THEN 1 END) AS pending,
         COUNT(CASE WHEN syncState = 'error' THEN 1 END) AS failed,
         COUNT(CASE WHEN syncState != 'error' AND syncError IS NOT NULL THEN 1 END) AS conflicts
       FROM events`,
    )
    .get() as { pending: number; failed: number; conflicts: number };
  return { pending: row.pending, failed: row.failed, conflicts: row.conflicts };
}

/** Events that exist only in AwakeN (made while Google wasn't connected). One-day changes go with their series. */
export function countLocalOnly(db: Database.Database): number {
  return (
    prepare(
        db,
        `SELECT COUNT(*) AS n FROM events
         WHERE deletedAt IS NULL AND syncState = 'local' AND googleEventId IS NULL AND seriesId IS NULL`,
      )
      .get() as { n: number }
  ).n;
}

/** Queues every local-only event for upload. Returns how many. */
export function queueLocalOnly(db: Database.Database): number {
  const count = countLocalOnly(db);
  prepare(
    db,
    `UPDATE events SET syncState = 'pending', syncError = NULL, changeSeq = changeSeq + 1
     WHERE deletedAt IS NULL AND syncState = 'local' AND googleEventId IS NULL`,
  ).run();
  return count;
}

/** Failed events first, then conflict notes, each by start. */
export function listFailed(db: Database.Database): FailedSyncItem[] {
  return (
    prepare(
        db,
        `SELECT id, title, startAt, allDay, deletedAt, skipped, syncError, syncState FROM events
         WHERE syncState = 'error' OR syncError IS NOT NULL
         ORDER BY syncState != 'error', startAt, id`,
      )
      .all() as Pick<
        EventRow,
        'id' | 'title' | 'startAt' | 'allDay' | 'deletedAt' | 'skipped' | 'syncError' | 'syncState'
      >[]
  ).map((row) => ({
    id: row.id,
    title: row.title,
    startAt: row.startAt,
    allDay: row.allDay === 1,
    deleted: row.deletedAt !== null || row.skipped === 1,
    error: row.syncError ?? 'Couldn’t sync with Google Calendar.',
    conflict: row.syncState !== 'error',
  }));
}

/** "Dismiss" on a conflict note. Errors aren't dismissed this way (they need a retry or an edit). */
export function dismissNote(db: Database.Database, id: string): void {
  prepare(db, `UPDATE events SET syncError = NULL WHERE id = ? AND syncState != 'error'`).run(id);
}

/** Puts a failed event back in the queue. false if it wasn't failed (already retried, say). */
export function retryFailed(db: Database.Database, id: string): boolean {
  return (
    prepare(db, `UPDATE events SET syncState = 'pending', syncError = NULL WHERE id = ? AND syncState = 'error'`)
      .run(id).changes > 0
  );
}

export function getLastSyncAt(db: Database.Database): string | null {
  return getSetting(db, LAST_SYNC_KEY);
}

export function setLastSyncAt(db: Database.Database, at: Date): void {
  setSetting(db, LAST_SYNC_KEY, at.toISOString(), at);
}

// ---- Pull (Phase 7) ----

/**
 * Google's nextSyncToken for the primary calendar. The version in the key forces one full sync
 * when it changes, e.g. when AwakeN starts importing something earlier syncs skipped.
 */
const SYNC_TOKEN_KEY = 'googleSyncToken:v2';
const LAST_PULL_KEY = 'googleLastPullAt';
/** The Google account the stored googleEventIds belong to. Kept after Disconnect. */
const LINKED_EMAIL_KEY = 'googleLinkedEmail';

export function getSyncToken(db: Database.Database): string | null {
  return getSetting(db, SYNC_TOKEN_KEY);
}

export function setSyncToken(db: Database.Database, token: string | null, now = new Date()): void {
  if (token === null) prepare(db, 'DELETE FROM settings WHERE key = ?').run(SYNC_TOKEN_KEY);
  else setSetting(db, SYNC_TOKEN_KEY, token, now);
}

export function getLastPullAt(db: Database.Database): string | null {
  return getSetting(db, LAST_PULL_KEY);
}

export function setLastPullAt(db: Database.Database, at: Date): void {
  setSetting(db, LAST_PULL_KEY, at.toISOString(), at);
}

export function getLinkedEmail(db: Database.Database): string | null {
  return getSetting(db, LINKED_EMAIL_KEY);
}

/** Links to this account. A different one also needs a full sync, so its sync token is dropped. */
export function setLinkedEmail(db: Database.Database, email: string, now = new Date()): void {
  if (getLinkedEmail(db) === email) return;
  db.transaction(() => {
    setSetting(db, LINKED_EMAIL_KEY, email, now);
    setSyncToken(db, null);
  })();
}

/** Any event (deleted ones too) that points at an event in the linked Google account. */
export function hasLinkedEvents(db: Database.Database): boolean {
  return prepare(db, 'SELECT 1 FROM events WHERE googleEventId IS NOT NULL LIMIT 1').get() !== undefined;
}

/**
 * "Unlink all events" after connecting a different account: every event forgets its Google ID and
 * etag and becomes local only (waiting edits included), so nothing old is sent to the new account.
 * Invitations become normal local events. Nothing is deleted. Returns how many changed.
 */
export function unlinkAll(db: Database.Database): number {
  return prepare(
      db,
      `UPDATE events
       SET googleEventId = NULL, googleEtag = NULL, syncedCopy = NULL, syncState = 'local', syncError = NULL,
           readOnly = 0, changeSeq = changeSeq + 1
       WHERE googleEventId IS NOT NULL OR syncState != 'local' OR syncError IS NOT NULL`,
    )
    .run().changes;
}

/**
 * The local event a Google event belongs to, deleted ones included: by stored Google ID, or else
 * by the ID AwakeN chose when inserting it (an insert whose reply never came back).
 */
export function findForGoogle(db: Database.Database, googleEventId: string, localId: string | null): PushItem | null {
  const row = (prepare(db, 'SELECT * FROM events WHERE googleEventId = ? LIMIT 1').get(googleEventId) ??
    (localId
      ? prepare(db, 'SELECT * FROM events WHERE id = ? AND googleEventId IS NULL').get(localId)
      : undefined)) as EventRow | undefined;
  return row ? toItem(db, row) : null;
}

/** What Google's version of an event sets locally. */
export interface RemoteVersion extends GoogleVersion {
  title: string;
  description: string | null;
  startAt: string;
  endAt: string;
  allDay: boolean;
  kind: CalendarEvent['kind'];
  reminderMinutes: number[] | null;
  recurrenceRule: string | null;
  readOnly: boolean;
  /** One day of a series: which series, which day, and whether it's deleted. */
  seriesId?: string;
  originalStart?: string;
  skipped?: boolean;
  /** Ticked in Google. undefined: it doesn't say (a deleted day), so the tick here stays. */
  done?: boolean;
}

function remoteColumns(remote: RemoteVersion) {
  return {
    googleEventId: remote.googleEventId,
    googleEtag: remote.googleEtag,
    syncedCopy: remote.syncedCopy,
    seriesId: remote.seriesId ?? null,
    originalStart: remote.originalStart ?? null,
    skipped: remote.skipped ? 1 : 0,
    title: remote.title,
    description: remote.description,
    startAt: remote.startAt,
    endAt: remote.endAt,
    allDay: remote.allDay ? 1 : 0,
    kind: remote.kind,
    reminderMinutes: JSON.stringify(remote.reminderMinutes),
    recurrenceRule: remote.recurrenceRule,
    readOnly: remote.readOnly ? 1 : 0,
  };
}

/** A new event from Google. updatedAt is when Google last changed it. */
export function insertImported(db: Database.Database, remote: RemoteVersion, updated: string, now: Date): string {
  const id = randomUUID();
  prepare(
    db,
    `INSERT INTO events
       (id, title, description, startAt, endAt, allDay, kind, completedAt, reminderMinutes,
        recurrenceRule, googleEventId, googleEtag, syncState, readOnly, syncedCopy, seriesId, originalStart, skipped,
        createdAt, updatedAt, deletedAt)
     VALUES
       (@id, @title, @description, @startAt, @endAt, @allDay, @kind, NULL, @reminderMinutes,
        @recurrenceRule, @googleEventId, @googleEtag, 'synced', @readOnly, @syncedCopy, @seriesId, @originalStart, @skipped,
        @createdAt, @updatedAt, NULL)`,
  ).run({ id, ...remoteColumns(remote), createdAt: now.toISOString(), updatedAt: updated });
  if (remote.done !== undefined) setTickFromGoogle(db, id, remote.done, now);
  return id;
}

/**
 * Takes Google's version (a deleted local copy comes back too). updatedAt is left alone: it's
 * the time of your last change here. note: what was overwritten, when it changed in both places;
 * otherwise an existing conflict note is kept.
 */
export function overwriteFromGoogle(
  db: Database.Database,
  id: string,
  remote: RemoteVersion,
  note: string | null,
  now: Date,
): void {
  prepare(
    db,
    `UPDATE events
     SET title = @title, description = @description, startAt = @startAt, endAt = @endAt, allDay = @allDay,
         kind = @kind, reminderMinutes = @reminderMinutes, recurrenceRule = @recurrenceRule,
         readOnly = @readOnly, googleEventId = @googleEventId, googleEtag = @googleEtag, syncedCopy = @syncedCopy,
         seriesId = COALESCE(@seriesId, seriesId), originalStart = COALESCE(@originalStart, originalStart),
         skipped = @skipped, deletedAt = NULL, syncState = 'synced',
         syncError = CASE WHEN @note IS NOT NULL THEN @note WHEN syncState = 'error' THEN NULL ELSE syncError END,
         changeSeq = changeSeq + 1
     WHERE id = @id`,
  ).run({ id, ...remoteColumns(remote), note });
  if (remote.done !== undefined) setTickFromGoogle(db, id, remote.done, now);
}

/** Google's copy of a ticked day lost its tick, but nobody unticked it: send it again. */
export function resendDay(db: Database.Database, id: string): void {
  prepare(db, `UPDATE events SET syncState = 'pending', changeSeq = changeSeq + 1 WHERE id = ?`).run(id);
}

/** Deleted in Google: deleted here too (soft delete, so it can come back). */
export function softDeleteFromGoogle(
  db: Database.Database,
  id: string,
  google: GoogleVersion,
  now: Date,
): void {
  prepare(
    db,
    `UPDATE events
     SET deletedAt = @now, syncState = 'synced', googleEventId = @googleEventId, googleEtag = @googleEtag,
         syncedCopy = @syncedCopy,
         syncError = CASE WHEN syncState = 'error' THEN NULL ELSE syncError END, changeSeq = changeSeq + 1
     WHERE id = @id`,
  ).run({ id, now: now.toISOString(), ...google });
}

/** Both places already have the same version (or have both deleted it): nothing left to do. */
export function markAgreed(
  db: Database.Database,
  id: string,
  google: GoogleVersion,
): void {
  prepare(
    db,
    `UPDATE events
     SET syncState = 'synced', googleEventId = @googleEventId, googleEtag = @googleEtag, syncedCopy = @syncedCopy,
         syncError = CASE WHEN syncState = 'error' THEN NULL ELSE syncError END
     WHERE id = @id`,
  ).run({ id, ...google });
}

/**
 * Changed in both places and the local version is newer: it stays (pending) and is sent next,
 * against Google's current etag so the patch goes through. note: what Google had.
 */
export function keepLocalVersion(
  db: Database.Database,
  id: string,
  google: GoogleVersion,
  note: string,
): void {
  prepare(
    db,
    `UPDATE events
     SET syncState = 'pending', googleEventId = @googleEventId, googleEtag = @googleEtag, syncedCopy = @syncedCopy,
         syncError = @note
     WHERE id = @id`,
  ).run({ id, ...google, note });
}

/**
 * Deleted in Google while edited here: shown as failed, never dropped. Retry sends it again with
 * Google's current etag (restoring it there); deleting it here also works.
 */
export function markDeletedInGoogle(
  db: Database.Database,
  id: string,
  google: GoogleVersion,
  message: string,
): void {
  prepare(
    db,
    `UPDATE events
     SET syncState = 'error', googleEventId = @googleEventId, googleEtag = @googleEtag, syncedCopy = @syncedCopy,
         syncError = @message
     WHERE id = @id`,
  ).run({ id, ...google, message });
}
