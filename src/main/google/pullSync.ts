import type Database from 'better-sqlite3';
import { subDays } from 'date-fns';
import { getSyncToken, setLastPullAt, setSyncToken } from '../db/repositories/eventSync';
import { applyRemote, type ApplyResult } from './applyRemote';
import { EVENTS_URL, googleErrorMessage, type CalendarReply, type CalendarRequest } from './calendarApi';
import type { GoogleEventResource } from './eventMapping';

/** The first (full) sync fetches events from this many days ago onward. */
export const FULL_SYNC_DAYS = 365;
/** Google's largest page. Most calendars fit in one. */
const PAGE_SIZE = 2500;
/**
 * Only the fields AwakeN uses. The same query (bar syncToken / timeMin / pageToken) is sent on
 * every sync, as Google asks: other parameters must match the initial sync.
 */
const FIELDS =
  'nextPageToken,nextSyncToken,items(id,etag,status,updated,summary,description,start,end,recurrence,' +
  'reminders,extendedProperties,organizer(self),recurringEventId,originalStartTime,eventType)';

export type PullOutcome =
  | { kind: 'done'; counts: Partial<Record<ApplyResult, number>> }
  /** No network, or not signed in: try again later, nothing was lost. */
  | { kind: 'offline' }
  | { kind: 'signed-out' }
  /** Google had a temporary problem (5xx, rate limit). */
  | { kind: 'later' }
  /** Google refused the request itself. */
  | { kind: 'failed'; message: string };

interface EventsPage {
  items?: GoogleEventResource[];
  nextPageToken?: string;
  nextSyncToken?: string;
}

export function listUrl(params: { syncToken?: string | null; timeMin?: string; pageToken?: string }): string {
  const query = new URLSearchParams({
    maxResults: String(PAGE_SIZE),
    // Deleted events are always in an incremental result; asking for them on the full sync too
    // keeps the two queries the same, and lets a re-sync after 410 see what was deleted meanwhile.
    showDeleted: 'true',
    // Repeating events as one item with its rule, as AwakeN stores them.
    singleEvents: 'false',
    fields: FIELDS,
  });
  // Google allows timeMin only without a sync token; incremental syncs never send it.
  if (params.syncToken) query.set('syncToken', params.syncToken);
  else if (params.timeMin) query.set('timeMin', params.timeMin);
  if (params.pageToken) query.set('pageToken', params.pageToken);
  return `${EVENTS_URL}?${query}`;
}

const isOk = (status: number) => status >= 200 && status < 300;

/**
 * Fetches what changed in the primary calendar since the stored sync token (or everything from
 * FULL_SYNC_DAYS ago, without one) and applies each event with applyRemote, page by page.
 * One-day changes are kept back until every page is in, because Google may list them before the
 * series they belong to.
 * The new sync token is stored only after the last page, so a pull that stops halfway starts
 * again from the old token next time (applying an event twice changes nothing).
 * 410 Gone: the token expired, so the token is dropped and a full sync starts. Local events are
 * never wiped for it; the full sync updates them in place.
 */
export async function pullChanges(
  db: Database.Database,
  send: (request: CalendarRequest) => Promise<CalendarReply>,
  now: Date,
): Promise<PullOutcome> {
  const counts: Partial<Record<ApplyResult, number>> = {};
  let syncToken = getSyncToken(db);
  let pageToken: string | undefined;
  let restarted = false;
  let days: GoogleEventResource[] = [];
  const apply = (item: GoogleEventResource) => {
    const result = applyRemote(db, item, now);
    counts[result] = (counts[result] ?? 0) + 1;
  };
  const timeMin = subDays(now, FULL_SYNC_DAYS).toISOString();

  for (;;) {
    const reply = await send({ method: 'GET', url: listUrl({ syncToken, timeMin, pageToken }) });
    if (reply.kind !== 'response') return reply;

    if (reply.status === 410 && !restarted) {
      setSyncToken(db, null);
      syncToken = null;
      pageToken = undefined;
      restarted = true;
      days = [];
      continue;
    }
    if (!isOk(reply.status)) {
      if (reply.status >= 500 || reply.status === 429 || reply.status === 403) {
        // 403 here is almost always a rate limit (a refused calendar would be 404 or 401).
        return { kind: 'later' };
      }
      return { kind: 'failed', message: `Google said: ${googleErrorMessage(reply.data) ?? `HTTP ${reply.status}`}` };
    }

    const page = (reply.data ?? {}) as EventsPage;
    for (const item of page.items ?? []) {
      if (item.recurringEventId) days.push(item);
      else apply(item);
    }
    if (page.nextPageToken) {
      pageToken = page.nextPageToken;
      continue;
    }
    days.forEach(apply);
    if (page.nextSyncToken) setSyncToken(db, page.nextSyncToken, now);
    setLastPullAt(db, now);
    return { kind: 'done', counts };
  }
}
