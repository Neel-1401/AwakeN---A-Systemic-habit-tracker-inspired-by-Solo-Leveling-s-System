import path from 'node:path';
import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it } from 'vitest';
import type { EventInput } from '../../../shared/ipc';
import { openDatabase } from '../index';
import { watchEventChanges } from '../eventChanges';
import { createEvent, deleteEvent, listEventsInRange, toggleTaskDone } from '../repositories/events';
import { markFailed } from '../repositories/eventSync';
import { toggleLog } from '../repositories/habitLogs';
import { createHabit } from '../repositories/habits';
import { setSetting } from '../repositories/settings';

const now = new Date(2026, 11, 25, 12);
const task: EventInput = {
  title: 'Report',
  description: null,
  kind: 'task',
  allDay: false,
  startAt: '2026-12-25T10:00:00.000Z',
  endAt: '2026-12-25T11:00:00.000Z',
  repeat: 'daily',
  reminderMinutes: [],
};

let db: Database.Database;
let version: () => number;
beforeEach(() => {
  db = openDatabase(':memory:', path.resolve(__dirname, '../../../../migrations'));
  version = watchEventChanges(db);
});

/** Whether doing this raises the version. */
function raises(change: () => void): boolean {
  const before = version();
  change();
  return version() > before;
}

describe('watchEventChanges', () => {
  it('goes up for every kind of change to calendar items', () => {
    let id = '';
    expect(raises(() => (id = createEvent(db, task, now, true).id))).toBe(true);
    expect(raises(() => toggleTaskDone(db, id, '2026-12-25', now, true))).toBe(true);
    expect(raises(() => toggleTaskDone(db, id, '2026-12-25', now, true))).toBe(true);
    // Only the sync state changes, but the calendar shows a warning icon for it.
    expect(raises(() => markFailed(db, id, 0, 'Google said no'))).toBe(true);
    expect(raises(() => deleteEvent(db, id, now, true))).toBe(true);
  });

  it('stays the same when the calendar would look the same', () => {
    createEvent(db, task, now, true);
    expect(raises(() => listEventsInRange(db, '2026-12-20', '2026-12-30'))).toBe(false);
    expect(raises(() => setSetting(db, 'googleLastSyncAt', now.toISOString(), now))).toBe(false);
    const gym = { name: 'Gym', color: '#A0674B', frequency: 'daily', reminderTime: null } as const;
    expect(raises(() => toggleLog(db, createHabit(db, gym, now).id, '2026-12-25', now))).toBe(false);
  });
});
