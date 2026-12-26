import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backupPathFor, installBackupPathFor, openDatabase } from '..';
import { runMigrations } from '../migrate';

const MIGRATIONS = path.resolve(__dirname, '../../../../migrations');
const RENT = '3f2b8c1e-9a4d-4e7f-8b21-0c6d5e4f3a29';
let folder: string;
let file: string;

beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'awaken-backup-'));
  file = path.join(folder, 'awaken.db');
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(folder, { recursive: true, force: true });
});

/** A database as it was before 7b, with a sync token and a ticked task on a monthly rule from Google. */
function oldDatabase() {
  const before7b = path.join(folder, 'old-migrations');
  fs.mkdirSync(before7b);
  for (const name of fs.readdirSync(MIGRATIONS).filter((n) => n < '0007')) {
    fs.copyFileSync(path.join(MIGRATIONS, name), path.join(before7b, name));
  }
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  runMigrations(db, before7b);
  const at = '2026-12-01T10:00:00.000Z';
  db.prepare(
    `INSERT INTO settings (key, value, updatedAt) VALUES ('googleSyncToken:v1', 'token', @at)`,
  ).run({ at });
  db.prepare(
    `INSERT INTO events (id, title, startAt, endAt, allDay, kind, completedAt, reminderMinutes, recurrenceRule,
                         syncState, createdAt, updatedAt)
     VALUES (@id, 'Rent', '2026-12-01', '2026-12-02', 1, 'task', @at, '[]', 'RRULE:FREQ=MONTHLY', 'local', @at, @at)`,
  ).run({ id: RENT, at });
  return db;
}

describe('the copy saved before 7b', () => {
  it('holds the database as it was, sync token included; the updated one starts a full sync', () => {
    // Left open, so the newest changes are still in the -wal file.
    const running = oldDatabase();
    const db = openDatabase(file, MIGRATIONS);

    const copy = new Database(backupPathFor(file), { readonly: true });
    expect(copy.prepare('SELECT title FROM events').all()).toEqual([{ title: 'Rent' }]);
    expect(copy.prepare(`SELECT value FROM settings WHERE key = 'googleSyncToken:v1'`).get()).toEqual({ value: 'token' });
    expect(copy.prepare(`SELECT 1 FROM _migrations WHERE id >= '0007'`).get()).toBeUndefined();
    expect(copy.pragma('integrity_check', { simple: true })).toBe('ok');

    expect(db.prepare(`SELECT 1 FROM settings WHERE key LIKE 'googleSyncToken%'`).get()).toBeUndefined();
    // The tick moved to the task's first day, with a proper ID.
    const [tick] = db.prepare('SELECT id, eventId, day FROM event_completions').all() as Record<string, string>[];
    expect(tick).toMatchObject({ eventId: RENT, day: '2026-12-01' });
    expect(tick.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
    copy.close();
    db.close();
    running.close();
  });

  it('is made once, and never for a new database', () => {
    const fresh = path.join(folder, 'fresh.db');
    openDatabase(fresh, MIGRATIONS).close();
    expect(fs.existsSync(backupPathFor(fresh))).toBe(false);

    oldDatabase().close();
    openDatabase(file, MIGRATIONS).close();
    const made = fs.statSync(backupPathFor(file)).mtimeMs;
    openDatabase(file, MIGRATIONS).close();
    expect(fs.statSync(backupPathFor(file)).mtimeMs).toBe(made);
  });

  it('if the copy can’t be saved, the database isn’t updated', () => {
    oldDatabase().close();
    // A folder in the way makes the copy fail.
    fs.mkdirSync(path.join(backupPathFor(file), 'in-the-way'), { recursive: true });
    expect(() => openDatabase(file, MIGRATIONS)).toThrow();
    const db = new Database(file);
    expect(db.prepare(`SELECT 1 FROM _migrations WHERE id >= '0007'`).get()).toBeUndefined();
    db.close();
  });
});

describe('the copy saved when the installed app first opens the database', () => {
  const installed = { installed: true };

  it('holds everything, and is made once', () => {
    // Left open, so the newest changes are still in the -wal file.
    const running = oldDatabase();
    openDatabase(file, MIGRATIONS, installed).close();
    const copy = new Database(installBackupPathFor(file), { readonly: true });
    expect(copy.prepare('SELECT title FROM events').all()).toEqual([{ title: 'Rent' }]);
    expect(copy.pragma('integrity_check', { simple: true })).toBe('ok');
    copy.close();
    running.close();

    const made = fs.statSync(installBackupPathFor(file)).mtimeMs;
    openDatabase(file, MIGRATIONS, installed).close();
    expect(fs.statSync(installBackupPathFor(file)).mtimeMs).toBe(made);
  });

  it('is only for the installed app, and never for a new database', () => {
    openDatabase(file, MIGRATIONS, installed).close();
    expect(fs.existsSync(installBackupPathFor(file))).toBe(false);
    openDatabase(file, MIGRATIONS).close();
    expect(fs.existsSync(installBackupPathFor(file))).toBe(false);
  });

  it('if it can’t be saved, the database isn’t opened', () => {
    oldDatabase().close();
    // A folder in the way of the temporary file makes the copy fail.
    fs.mkdirSync(path.join(`${installBackupPathFor(file)}.tmp`, 'in-the-way'), { recursive: true });
    expect(() => openDatabase(file, MIGRATIONS, installed)).toThrow();
  });
});
