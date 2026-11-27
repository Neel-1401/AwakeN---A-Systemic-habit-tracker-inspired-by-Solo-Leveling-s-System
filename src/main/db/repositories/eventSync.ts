import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { CalendarEvent } from '../../../core/types';
import type { FailedSyncItem } from '../../../shared/ipc';
import { rowToEvent, type EventRow } from './events';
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
}

const LAST_SYNC_KEY = 'googleLastSyncAt';

export function listPending(db: Database.Database): PushItem[] {
  return (
    // Invitations are never pushed (they can't become pending; this makes sure).
    db.prepare(`SELECT * FROM events WHERE syncState = 'pending' AND readOnly = 0 ORDER BY updatedAt, id`).all() as EventRow[]
  ).map((row) => ({ event: rowToEvent(row), changeSeq: row.changeSeq }));
}

export function getPushItem(db: Database.Database, id: string): PushItem | null {
  const row = db.prepare('SELECT * FROM events WHERE id = ?').get(id) as EventRow | undefined;
  return row ? { event: rowToEvent(row), changeSeq: row.changeSeq } : null;
}

/**
 * Google has this version: remember its ID and etag. A pending event's syncError can only be a
 * conflict note (errors are cleared when it goes back to pending), so it's kept.
 */
export function markPushed(
  db: Database.Database,
  id: string,
  changeSeq: number,
  google: { googleEventId: string; googleEtag: string },
): void {
  db.prepare(
    `UPDATE events
     SET googleEventId = @googleEventId, googleEtag = @googleEtag,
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
  db.prepare(
    `UPDATE events SET googleEventId = @googleEventId, googleEtag = @googleEtag
     WHERE id = @id AND syncState = 'pending'`,
  ).run({ id, ...google });
}

/** A deleted event that never reached Google: nothing to do there. */
export function markLocalOnly(db: Database.Database, id: string, changeSeq: number): void {
  db.prepare(
    `UPDATE events SET syncState = 'local', syncError = NULL
     WHERE id = ? AND changeSeq = ? AND syncState = 'pending'`,
  ).run(id, changeSeq);
}

/** Google refused this version. Shown with a warning icon until a retry or a new edit. */
export function markFailed(db: Database.Database, id: string, changeSeq: number, message: string): void {
  db.prepare(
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
  const row = db
    .prepare(
      `SELECT
         COUNT(CASE WHEN syncState = 'pending' THEN 1 END) AS pending,
         COUNT(CASE WHEN syncState = 'error' THEN 1 END) AS failed,
         COUNT(CASE WHEN syncState != 'error' AND syncError IS NOT NULL THEN 1 END) AS conflicts
       FROM events`,
    )
    .get() as { pending: number; failed: number; conflicts: number };
  return { pending: row.pending, failed: row.failed, conflicts: row.conflicts };
}

/** Events that exist only in AwakeN (made while Google wasn't connected). */
export function countLocalOnly(db: Database.Database): number {
  return (
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM events
         WHERE deletedAt IS NULL AND syncState = 'local' AND googleEventId IS NULL`,
      )
      .get() as { n: number }
  ).n;
}

/** Queues every local-only event for upload. Returns how many. */
export function queueLocalOnly(db: Database.Database): number {
  return db
    .prepare(
      `UPDATE events SET syncState = 'pending', syncError = NULL, changeSeq = changeSeq + 1
       WHERE deletedAt IS NULL AND syncState = 'local' AND googleEventId IS NULL`,
    )
    .run().changes;
}

/** Failed events first, then conflict notes, each by start. */
export function listFailed(db: Database.Database): FailedSyncItem[] {
  return (
    db
      .prepare(
        `SELECT id, title, startAt, allDay, deletedAt, syncError, syncState FROM events
         WHERE syncState = 'error' OR syncError IS NOT NULL
         ORDER BY syncState != 'error', startAt, id`,
      )
      .all() as Pick<EventRow, 'id' | 'title' | 'startAt' | 'allDay' | 'deletedAt' | 'syncError' | 'syncState'>[]
  ).map((row) => ({
    id: row.id,
    title: row.title,
    startAt: row.startAt,
    allDay: row.allDay === 1,
    deleted: row.deletedAt !== null,
    error: row.syncError ?? 'Couldn’t sync with Google Calendar.',
    conflict: row.syncState !== 'error',
  }));
}

/** "Dismiss" on a conflict note. Errors aren't dismissed this way (they need a retry or an edit). */
export function dismissNote(db: Database.Database, id: string): void {
  db.prepare(`UPDATE events SET syncError = NULL WHERE id = ? AND syncState != 'error'`).run(id);
}

/** Puts a failed event back in the queue. false if it wasn't failed (already retried, say). */
export function retryFailed(db: Database.Database, id: string): boolean {
  return (
    db
      .prepare(`UPDATE events SET syncState = 'pending', syncError = NULL WHERE id = ? AND syncState = 'error'`)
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
const SYNC_TOKEN_KEY = 'googleSyncToken:v1';
const LAST_PULL_KEY = 'googleLastPullAt';
/** The Google account the stored googleEventIds belong to. Kept after Disconnect. */
const LINKED_EMAIL_KEY = 'googleLinkedEmail';

export function getSyncToken(db: Database.Database): string | null {
  return getSetting(db, SYNC_TOKEN_KEY);
}

export function setSyncToken(db: Database.Database, token: string | null, now = new Date()): void {
  if (token === null) db.prepare('DELETE FROM settings WHERE key = ?').run(SYNC_TOKEN_KEY);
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
  return db.prepare('SELECT 1 FROM events WHERE googleEventId IS NOT NULL LIMIT 1').get() !== undefined;
}

/**
 * "Unlink all events" after connecting a different account: every event forgets its Google ID and
 * etag and becomes local only (waiting edits included), so nothing old is sent to the new account.
 * Invitations become normal local events. Nothing is deleted. Returns how many changed.
 */
export function unlinkAll(db: Database.Database): number {
  return db
    .prepare(
      `UPDATE events
       SET googleEventId = NULL, googleEtag = NULL, syncState = 'local', syncError = NULL,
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
  const row = (db.prepare('SELECT * FROM events WHERE googleEventId = ? LIMIT 1').get(googleEventId) ??
    (localId
      ? db.prepare('SELECT * FROM events WHERE id = ? AND googleEventId IS NULL').get(localId)
      : undefined)) as EventRow | undefined;
  return row ? { event: rowToEvent(row), changeSeq: row.changeSeq } : null;
}

/** What Google's version of an event sets locally. */
export interface RemoteVersion {
  googleEventId: string;
  googleEtag: string | null;
  title: string;
  description: string | null;
  startAt: string;
  endAt: string;
  allDay: boolean;
  kind: CalendarEvent['kind'];
  reminderMinutes: number[] | null;
  recurrenceRule: string | null;
  readOnly: boolean;
}

function remoteColumns(remote: RemoteVersion) {
  return {
    googleEventId: remote.googleEventId,
    googleEtag: remote.googleEtag,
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
  db.prepare(
    `INSERT INTO events
       (id, title, description, startAt, endAt, allDay, kind, completedAt, reminderMinutes,
        recurrenceRule, googleEventId, googleEtag, syncState, readOnly, createdAt, updatedAt, deletedAt)
     VALUES
       (@id, @title, @description, @startAt, @endAt, @allDay, @kind, NULL, @reminderMinutes,
        @recurrenceRule, @googleEventId, @googleEtag, 'synced', @readOnly, @createdAt, @updatedAt, NULL)`,
  ).run({ id, ...remoteColumns(remote), createdAt: now.toISOString(), updatedAt: updated });
  return id;
}

/**
 * Takes Google's version (a deleted local copy comes back too). updatedAt is left alone: it's
 * the time of your last change here. note: what was overwritten, when it changed in both places;
 * otherwise an existing conflict note is kept.
 */
export function overwriteFromGoogle(db: Database.Database, id: string, remote: RemoteVersion, note: string | null): void {
  db.prepare(
    `UPDATE events
     SET title = @title, description = @description, startAt = @startAt, endAt = @endAt, allDay = @allDay,
         kind = @kind, reminderMinutes = @reminderMinutes, recurrenceRule = @recurrenceRule,
         readOnly = @readOnly, googleEventId = @googleEventId, googleEtag = @googleEtag,
         deletedAt = NULL, syncState = 'synced',
         syncError = CASE WHEN @note IS NOT NULL THEN @note WHEN syncState = 'error' THEN NULL ELSE syncError END,
         changeSeq = changeSeq + 1
     WHERE id = @id`,
  ).run({ id, ...remoteColumns(remote), note });
}

/** Deleted in Google: deleted here too (soft delete, so it can come back). */
export function softDeleteFromGoogle(
  db: Database.Database,
  id: string,
  google: { googleEventId: string; googleEtag: string | null },
  now: Date,
): void {
  db.prepare(
    `UPDATE events
     SET deletedAt = @now, syncState = 'synced', googleEventId = @googleEventId, googleEtag = @googleEtag,
         syncError = CASE WHEN syncState = 'error' THEN NULL ELSE syncError END, changeSeq = changeSeq + 1
     WHERE id = @id`,
  ).run({ id, now: now.toISOString(), ...google });
}

/** Deleted in both places: nothing left to do. */
export function markBothDeleted(
  db: Database.Database,
  id: string,
  google: { googleEventId: string; googleEtag: string | null },
): void {
  db.prepare(
    `UPDATE events
     SET syncState = 'synced', googleEventId = @googleEventId, googleEtag = @googleEtag,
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
  google: { googleEventId: string; googleEtag: string | null },
  note: string,
): void {
  db.prepare(
    `UPDATE events
     SET syncState = 'pending', googleEventId = @googleEventId, googleEtag = @googleEtag, syncError = @note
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
  google: { googleEventId: string; googleEtag: string | null },
  message: string,
): void {
  db.prepare(
    `UPDATE events
     SET syncState = 'error', googleEventId = @googleEventId, googleEtag = @googleEtag, syncError = @message
     WHERE id = @id`,
  ).run({ id, ...google, message });
}
