import type Database from 'better-sqlite3';
import { toDay } from '../core/dates';
import { rowToEvent, type EventRow } from './db/repositories/events';
import { getLogs } from './db/repositories/habitLogs';
import { listHabits } from './db/repositories/habits';
import { getAppSettings } from './db/repositories/settings';

/** Goes up if the shape of the file ever changes, so a later import can tell. */
const FORMAT_VERSION = 1;

/**
 * Everything you have in AwakeN, for the JSON export: habits (archived ones too), ticks, calendar
 * items and settings. Deleted things are left out, and so is what only syncing needs: the Google
 * account, its sync token and each event's sync state.
 */
export function exportData(db: Database.Database, now = new Date()) {
  const live = `SELECT id FROM events WHERE deletedAt IS NULL`;
  const events = db
    .prepare(
      `SELECT * FROM events WHERE deletedAt IS NULL AND (seriesId IS NULL OR seriesId IN (${live}))
       ORDER BY startAt, id`,
    )
    .all() as EventRow[];
  return {
    app: 'AwakeN',
    formatVersion: FORMAT_VERSION,
    exportedAt: now.toISOString(),
    habits: listHabits(db).map(({ deletedAt: _, ...habit }) => habit),
    habitLogs: getLogs(db, '0000-01-01', '9999-12-31').map(({ deletedAt: _, ...log }) => log),
    events: events.map((row) => {
      const { deletedAt: _, googleEtag: _etag, syncState: _state, syncError: _error, ...event } = rowToEvent(row);
      return event;
    }),
    /** Ticked days of repeating tasks. */
    eventCompletions: db
      .prepare(
        `SELECT id, eventId, day, completedAt, createdAt, updatedAt FROM event_completions
         WHERE deletedAt IS NULL AND eventId IN (${live}) ORDER BY day, id`,
      )
      .all(),
    settings: getAppSettings(db),
  };
}

export const exportFileName = (now = new Date()) => `AwakeN export ${toDay(now)}.json`;
