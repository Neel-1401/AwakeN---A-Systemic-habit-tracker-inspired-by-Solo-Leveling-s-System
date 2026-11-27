import type Database from 'better-sqlite3';
import type { SyncStatus } from '../../shared/ipc';
import { getLinkedEmail, hasLinkedEvents, setLinkedEmail } from '../db/repositories/eventSync';

/**
 * Which Google account AwakeN's events belong to. Stored events keep Google IDs from one account
 * (the "linked" one, remembered even after Disconnect). Connecting a different account while any
 * event has such an ID would send those IDs to the wrong calendar, so syncing pauses and the app
 * asks first: unlink everything, or cancel.
 */

/** The two accounts when they differ and it matters (some event points at the old one). */
export function accountChangeFor(db: Database.Database, connectedEmail: string | null): SyncStatus['accountChange'] {
  const linked = getLinkedEmail(db);
  if (!connectedEmail || !linked || sameAccount(linked, connectedEmail) || !hasLinkedEvents(db)) return null;
  return { linked, connected: connectedEmail };
}

/**
 * Records the connected account as the linked one when that's safe: nothing was linked yet,
 * it's the same account, or no event points at the old one. Otherwise leaves it for the user.
 */
export function linkIfSafe(db: Database.Database, connectedEmail: string | null, now = new Date()): void {
  if (!connectedEmail || accountChangeFor(db, connectedEmail)) return;
  const linked = getLinkedEmail(db);
  if (linked && sameAccount(linked, connectedEmail)) return;
  setLinkedEmail(db, connectedEmail, now);
}

/** Google treats email addresses case-insensitively. */
function sameAccount(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}
