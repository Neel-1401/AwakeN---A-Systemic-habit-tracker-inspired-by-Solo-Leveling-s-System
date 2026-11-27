import type Database from 'better-sqlite3';
import { format, parseISO } from 'date-fns';
import type { CalendarEvent } from '../../core/types';
import {
  adoptGoogleEvent,
  findForGoogle,
  insertImported,
  keepLocalVersion,
  markBothDeleted,
  markDeletedInGoogle,
  overwriteFromGoogle,
  softDeleteFromGoogle,
  type RemoteVersion,
} from '../db/repositories/eventSync';
import { fromGoogle, isImportable, localIdFor, type GoogleEventResource } from './eventMapping';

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
  /** Deleted in Google but edited in AwakeN: marked failed, the edit kept. */
  | 'deleted-in-google';

export const DELETED_IN_GOOGLE_EDITED_HERE =
  'Deleted in Google Calendar after you changed it here. Retry puts it back in Google, or delete it here.';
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
 * Repeating-event exceptions and working-location entries are skipped (Phase 7b decides).
 */
export function applyRemote(db: Database.Database, resource: GoogleEventResource, now: Date): ApplyResult {
  if (!resource?.id || !isImportable(resource)) return 'skipped';
  return db.transaction((): ApplyResult => {
    const cancelled = resource.status === 'cancelled';
    const ids = { googleEventId: resource.id, googleEtag: resource.etag ?? null };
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
    if (local.googleEventId && resource.etag && local.googleEtag === resource.etag) return 'unchanged';
    const changedHere = local.syncState === 'pending' || local.syncState === 'error';
    const localVersion: Version = { ...local, deleted: Boolean(local.deletedAt) };

    if (cancelled) {
      if (local.deletedAt) {
        markBothDeleted(db, local.id, ids);
        return 'deleted';
      }
      if (changedHere) {
        markDeletedInGoogle(db, local.id, ids, DELETED_IN_GOOGLE_EDITED_HERE);
        return 'deleted-in-google';
      }
      softDeleteFromGoogle(db, local.id, ids, now);
      return 'deleted';
    }

    const imported = fromGoogle(resource);
    if (!imported) return 'skipped';
    const remote: RemoteVersion = { ...ids, ...imported };
    if (!changedHere) {
      overwriteFromGoogle(db, local.id, remote, null);
      return 'updated';
    }

    const googleTime = resource.updated ? Date.parse(resource.updated) : Number.NaN;
    const localNewer = !Number.isNaN(googleTime) && Date.parse(local.updatedAt) > googleTime;
    if (localNewer) {
      keepLocalVersion(db, local.id, ids, localWonNote(imported));
      return 'local-won';
    }
    overwriteFromGoogle(db, local.id, remote, googleWonNote(localVersion));
    return 'google-won';
  })();
}
