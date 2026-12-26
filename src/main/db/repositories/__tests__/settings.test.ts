import path from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { DEFAULT_LOOK } from '../../../../core/theme';
import { runMigrations } from '../../migrate';
import { getAppSettings, setSetting, updateAppSettings } from '../settings';

function createTestDb(): Database.Database {
  const db = new Database(':memory:');
  runMigrations(db, path.resolve(__dirname, '../../../../../migrations'));
  return db;
}

describe('settings repository', () => {
  it('starts with the dark theme, Monday weeks and the Today view', () => {
    expect(getAppSettings(createTestDb())).toEqual({
      theme: 'dark',
      weekStartsOn: 1,
      habitsView: 'today',
      habitNotifications: true,
      reminderSound: true,
      closeToTray: true,
      look: DEFAULT_LOOK,
    });
  });

  it('changes only the fields given and persists them', () => {
    const db = createTestDb();
    expect(updateAppSettings(db, { theme: 'dark' })).toMatchObject({ theme: 'dark', weekStartsOn: 1 });
    expect(updateAppSettings(db, { weekStartsOn: 0 })).toMatchObject({ theme: 'dark', weekStartsOn: 0 });
    expect(updateAppSettings(db, { habitsView: 'year' })).toMatchObject({ habitsView: 'year' });
    expect(updateAppSettings(db, { reminderSound: false })).toMatchObject({ reminderSound: false });
    expect(updateAppSettings(db, { closeToTray: false })).toMatchObject({ closeToTray: false });
    expect(updateAppSettings(db, { habitNotifications: false })).toEqual({
      theme: 'dark',
      weekStartsOn: 0,
      habitsView: 'year',
      habitNotifications: false,
      reminderSound: false,
      closeToTray: false,
      look: DEFAULT_LOOK,
    });
    expect(getAppSettings(db)).toMatchObject({ habitNotifications: false });
  });

  it('saves the look whole', () => {
    const db = createTestDb();
    const look = { ...DEFAULT_LOOK, dust: false, colors: { ...DEFAULT_LOOK.colors, accent: '#ffffff' } };
    updateAppSettings(db, { look });
    expect(getAppSettings(db).look).toEqual(look);
  });

  it('falls back to defaults for unrecognised stored values', () => {
    const db = createTestDb();
    setSetting(db, 'theme', 'purple');
    setSetting(db, 'weekStartsOn', '3');
    setSetting(db, 'habitsView', 'week');
    setSetting(db, 'habitNotifications', 'maybe');
    setSetting(db, 'reminderSound', 'maybe');
    setSetting(db, 'closeToTray', 'maybe');
    setSetting(db, 'look', '{"colors":'); // cut off
    expect(getAppSettings(db)).toEqual({
      theme: 'dark',
      weekStartsOn: 1,
      habitsView: 'today',
      habitNotifications: true,
      reminderSound: true,
      closeToTray: true,
      look: DEFAULT_LOOK,
    });
  });
});
