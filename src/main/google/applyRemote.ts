import type Database from 'better-sqlite3';
import { format, parseISO } from 'date-fns';
import { seriesDaySpan } from '../../core/calendar';
import type { CalendarEvent } from '../../core/types';
import {
  adoptGoogleEvent,
  adoptVersion,
  findDayRow,
  findForGoogle,
  hasUnsentDays,
  insertImported,
  keepLocalVersion,
  markBothDeleted,
  markDeletedInGoogle,
  overwriteFromGoogle,
  reviveResetDays,
  softDeleteFromGoogle,
  type RemoteVersion,
} from '../db/repositories/eventSync';
import { releaseDays } from '../db/repositories/events';
import {
  contentOf,
  contentOfEvent,
  fromGoogle,
  isImportable,
  localIdFor,
  originalStartOf,
  type GoogleEventResource,
} from './eventMapping';

/** What happened to one Google event. Counted in tests; never logged with contents. */
export type ApplyResult =
  | 'created'
  | 'updated'
  | 'deleted'
  | 'unchanged'
  | 'skipped'
  /** Changed in both places: Google's newer version replaced AwakeN's (noted). */
  | 'google-won'
  /** Changed in both places: AwakeN's newer version stays pending, to be sent (noted). */
  | 'local-won'
  /** Changed here only: Google's copy just has a new etag (now stored). Still to be sent. */
  | 'still-ours'
  /** Deleted in Google but edited in AwakeN: marked failed, the edit kept. */
  | 'deleted-in-google';

export const DELETED_IN_GOOGLE_EDITED_HERE =
  'Deleted in Google Calendar after you changed it here. Retry puts it back in Google, or delete it here.';
export const DAY_NO_LONGER_REPEATS =
  'The repeat was changed in Google Calendar and no longer has this day, so your change to it wasn’t sent. Retry checks again, or delete it here.';
const MAX_NOTE_LENGTH = 300;
const MAX_TITLE_IN_NOTE = 80;

type Version = Pick<CalendarEvent, 'title' | 'startAt' | 'allDay'> & { deleted?: boolean };

/** “Dentist”, Tue 3 Dec 2026, 10:00 am: the small "conflict copy" kept of the version that lost. */
function describeVersion(version: Version): string {
  if (version.deleted) return 'deleted';
  const title =
    version.title.length > MAX_TITLE_IN_NOTE ? `${version.title.slice(0, MAX_TITLE_IN_NOTE)}…` : version.title;
  const start = parseISO(version.startAt);
  const when = version.allDay
    ? format(start, 'EEE d MMM yyyy')
    : `${format(start, 'EEE d MMM yyyy')}, ${format(start, 'h:mm a').toLowerCase()}`;
  return `“${title}”, ${when}`;
}

export function googleWonNote(local: Version): string {
  return `Changed in both places. Google Calendar’s version was newer and was kept. AwakeN’s version was: ${describeVersion(local)}.`.slice(
    0,
    MAX_NOTE_LENGTH,
  );
}

export function localWonNote(remote: Version): string {
  return `Changed in both places. AwakeN’s version was newer and was sent to Google. Google’s version was: ${describeVersion(remote)}.`.slice(
    0,
    MAX_NOTE_LENGTH,
  );
}

/**
 * Brings one Google event into the database (one item of a pull, or the event Google returned
 * after refusing a push with 412):
 * - new in Google: imported as 'synced'
 * - same etag as stored: nothing changed in Google (often our own push coming back)
 * - changed in Google, not changed here: Google's version replaces ours; deleted there → deleted here
 * - changed in both places ('pending' or 'error' here, and a different etag): the newer of Google's
 *   `updated` and our updatedAt wins, and the event gets a note describing the version that lost.
 *   On a tie Google wins. Deleted in Google while edited here is never resolved silently: it's
 *   marked failed with the edit kept.
 * One changed or deleted day of a repeating event follows the same rules (applyRemoteDay).
 * Working-location entries are skipped.
 */
export function applyRemote(db: Database.Database, resource: GoogleEventResource, now: Date): ApplyResult {
  if (!resource?.id || !isImportable(resource)) return 'skipped';
  return db.transaction((): ApplyResult => {
    const cancelled = resource.status === 'cancelled';
    const content = contentOf(resource);
    const ids = { googleEventId: resource.id, googleEtag: resource.etag ?? null, syncedCopy: content };

    if (resource.recurringEventId) {
      const series = findForGoogle(db, resource.recurringEventId, localIdFor(resource.recurringEventId));
      if (series) return applyRemoteDay(db, series.event, resource, now);
      // Invited to just this one day: there's no series here, so it's an event of its own.
    }
    const found = findForGoogle(db, resource.id, localIdFor(resource.id));

    if (!found) {
      if (cancelled) return 'skipped';
      const imported = fromGoogle(resource);
      if (!imported) return 'skipped';
      insertImported(db, { ...ids, ...imported }, resource.updated ?? now.toISOString(), now);
      return 'created';
    }

    const local = found.event;
    // Found by AwakeN's own ID: our insert reached Google but its reply didn't come back. Google
    // has our version, not a rival one, so take over its ID and etag; the patch that follows
    // sends anything changed since.
    if (!local.googleEventId && !cancelled) {
      adoptGoogleEvent(db, local.id, { googleEventId: resource.id, googleEtag: resource.etag ?? '' });
      return 'unchanged';
    }
    if (local.googleEventId && resource.etag && local.googleEtag === resource.etag) {
      adoptVersion(db, local.id, ids);
      return 'unchanged';
    }
    const changedHere = local.syncState === 'pending' || local.syncState === 'error';
    const localVersion: Version = { ...local, deleted: Boolean(local.deletedAt) };

    if (cancelled) {
      if (local.deletedAt) {
        markBothDeleted(db, local.id, ids);
        return 'deleted';
      }
      // A series counts as changed here when one of its days was.
      if (changedHere || hasUnsentDays(db, local.id)) {
        // A day comes back cancelled without its series when Google has reset it (applyRemoteDay
        // handles a day that somebody deleted).
        markDeletedInGoogle(db, local.id, ids, local.seriesId ? DAY_NO_LONGER_REPEATS : DELETED_IN_GOOGLE_EDITED_HERE);
        return 'deleted-in-google';
      }
      softDeleteFromGoogle(db, local.id, ids, now);
      releaseDays(db, local.id);
      return 'deleted';
    }

    const imported = fromGoogle(resource);
    if (!imported) return 'skipped';
    const remote: RemoteVersion = { ...ids, ...imported };
    if (!changedHere) {
      overwriteFromGoogle(db, local.id, remote, null);
      return 'updated';
    }
    if (content === found.syncedCopy) {
      adoptVersion(db, local.id, ids);
      return 'still-ours';
    }

    const googleTime = resource.updated ? Date.parse(resource.updated) : Number.NaN;
    const localNewer = !Number.isNaN(googleTime) && Date.parse(local.updatedAt) > googleTime;
    if (localNewer) {
      keepLocalVersion(db, local.id, ids, localWonNote(imported));
      return 'local-won';
    }
    overwriteFromGoogle(db, local.id, remote, googleWonNote(localVersion));
    reviveResetDays(db, local.id);
    return 'google-won';
  })();
}

/**
 * One changed or deleted day of a series, by the same rules as a whole event. "Deleted" here means
 * that day only. A day whose version in Google is exactly what the series says has no change (any
 * more), so it needs no row.
 */
function applyRemoteDay(
  db: Database.Database,
  series: CalendarEvent,
  resource: GoogleEventResource,
  now: Date,
): ApplyResult {
  const originalStart = originalStartOf(resource);
  const content = contentOf(resource);
  // The series is being deleted here: its days go with it.
  if (!originalStart || !content || series.deletedAt) return 'skipped';

  const cancelled = resource.status === 'cancelled';
  const planned = { ...series, ...seriesDaySpan(series, originalStart), recurrenceRule: null };
  const plain = content === contentOfEvent(planned);
  const ids = { googleEventId: resource.id, googleEtag: resource.etag ?? null, syncedCopy: content };
  // Google may send little more than the IDs of a deleted day.
  const version = cancelled ? { ...planned, description: planned.description ?? null } : fromGoogle(resource)!;
  const remote: RemoteVersion = {
    ...ids,
    title: version.title,
    description: version.description,
    startAt: version.startAt,
    endAt: version.endAt,
    allDay: version.allDay,
    kind: version.kind,
    reminderMinutes: version.reminderMinutes,
    recurrenceRule: null,
    readOnly: Boolean(series.readOnly || version.readOnly),
    seriesId: series.id,
    originalStart,
    skipped: cancelled,
  };

  const found = findDayRow(db, series.id, originalStart) ?? findForGoogle(db, resource.id, null);
  if (!found) {
    if (plain) return 'unchanged';
    insertImported(db, remote, resource.updated ?? now.toISOString(), now);
    return 'created';
  }

  const local = found.event;
  const seenBefore = content === found.syncedCopy;
  if (local.syncState !== 'pending' && local.syncState !== 'error') {
    if (seenBefore) {
      // Only its etag is new (Google renews it when the series or another day changes).
      adoptVersion(db, local.id, ids);
      return 'unchanged';
    }
    if (plain) {
      softDeleteFromGoogle(db, local.id, ids, now);
      return 'deleted';
    }
    overwriteFromGoogle(db, local.id, remote, null);
    return cancelled ? 'deleted' : 'updated';
  }

  // Changed here too. '*': our own change to the series rewrote Google's copy, which isn't news.
  if (seenBefore || (found.syncedCopy === '*' && !cancelled)) {
    adoptVersion(db, local.id, ids);
    return 'still-ours';
  }
  const undone = Boolean(local.deletedAt);
  if (cancelled && !undone) {
    if (local.skipped) {
      overwriteFromGoogle(db, local.id, remote, null);
      return 'deleted';
    }
    markDeletedInGoogle(db, local.id, ids, DELETED_IN_GOOGLE_EDITED_HERE);
    return 'deleted-in-google';
  }
  if (plain && undone) {
    markBothDeleted(db, local.id, ids);
    return 'unchanged';
  }
  const googleTime = resource.updated ? Date.parse(resource.updated) : Number.NaN;
  if (!Number.isNaN(googleTime) && Date.parse(local.updatedAt) > googleTime) {
    keepLocalVersion(db, local.id, ids, localWonNote({ ...remote, deleted: cancelled }));
    return 'local-won';
  }
  overwriteFromGoogle(db, local.id, remote, googleWonNote({ ...local, deleted: undone || local.skipped }));
  return 'google-won';
}
