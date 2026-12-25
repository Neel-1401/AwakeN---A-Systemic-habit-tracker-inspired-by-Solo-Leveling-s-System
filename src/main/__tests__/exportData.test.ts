import path from 'node:path';
import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it } from 'vitest';
import type { EventInput } from '../../shared/ipc';
import { runMigrations } from '../db/migrate';
import { createEvent, deleteDay, deleteEvent, toggleTaskDone } from '../db/repositories/events';
import { toggleLog } from '../db/repositories/habitLogs';
import { archiveHabit, createHabit, deleteHabit } from '../db/repositories/habits';
import { setSetting } from '../db/repositories/settings';
import { exportData, exportFileName } from '../exportData';

const now = new Date(2026, 11, 25, 12);
const gym = { name: 'Gym', color: '#A0674B', frequency: 'weekdays', weekdays: [1, 3], reminderTime: '18:00', area: 'gym' } as const;
const task: EventInput = {
  title: 'Water plants',
  description: null,
  kind: 'task',
  allDay: false,
  startAt: new Date(2026, 11, 24, 9).toISOString(),
  endAt: new Date(2026, 11, 24, 10).toISOString(),
  repeat: 'daily',
  reminderMinutes: [10],
};

let db: Database.Database;
beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db, path.resolve(__dirname, '../../../migrations'));
});

describe('exportData', () => {
  it('has habits (archived too), ticks, events with their one-day changes, and settings', () => {
    const habit = createHabit(db, { ...gym, weekdays: [1, 3] }, now);
    toggleLog(db, habit.id, '2026-12-23', now);
    archiveHabit(db, habit.id, now);
    const series = createEvent(db, task, now, true);
    toggleTaskDone(db, series.id, '2026-12-25', now, true);
    deleteDay(db, series.id, new Date(2026, 11, 26, 9).toISOString(), now, true);

    const data = JSON.parse(JSON.stringify(exportData(db, now)));
    expect(data).toMatchObject({ app: 'AwakeN', formatVersion: 1, exportedAt: now.toISOString() });
    expect(data.habits).toMatchObject([{ id: habit.id, name: 'Gym', weekdays: [1, 3], area: 'gym', archivedAt: now.toISOString() }]);
    expect(data.habitLogs).toMatchObject([{ habitId: habit.id, date: '2026-12-23' }]);
    expect(data.events[0]).toMatchObject({ id: series.id, title: 'Water plants', reminderMinutes: [10] });
    expect(data.events.filter((e: { skipped: boolean }) => e.skipped)).toMatchObject([{ seriesId: series.id }]);
    expect(data.eventCompletions).toMatchObject([{ eventId: series.id, day: '2026-12-25' }]);
    expect(data.settings).toMatchObject({ theme: 'dark', weekStartsOn: 1 });
  });

  it('leaves out deleted things and everything about the Google account', () => {
    const habit = createHabit(db, { ...gym, weekdays: [1, 3] }, now);
    toggleLog(db, habit.id, '2026-12-23', now);
    deleteHabit(db, habit.id, now);
    const series = createEvent(db, task, now, true);
    toggleTaskDone(db, series.id, '2026-12-25', now, true);
    deleteEvent(db, series.id, now, true);
    setSetting(db, 'googleLinkedEmail', 'someone@example.com', now);
    setSetting(db, 'googleSyncToken:v1', 'sync-token-value', now);

    const data = exportData(db, now);
    expect(data).toMatchObject({ habits: [], habitLogs: [], events: [], eventCompletions: [] });
    const text = JSON.stringify(data);
    expect(text).not.toContain('someone@example.com');
    expect(text).not.toContain('sync-token-value');
  });

  it('names the file after the day', () => {
    expect(exportFileName(now)).toBe('AwakeN export 2026-12-25.json');
  });
});
