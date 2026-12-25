import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { runMigrations } from './migrate';

/** The migration that also makes the next Google sync a full one (Phase 7b). */
const BACKED_UP_MIGRATION = '0007_event_days.sql';

export const backupPathFor = (filePath: string): string =>
  path.join(path.dirname(filePath), `${path.basename(filePath, '.db')}-backup-before-7b.db`);

/**
 * Saves a copy of an existing database next to it before migration 0007 touches it. Returns its
 * path, or null when there's nothing to save. If the copy fails this throws, so the migration
 * doesn't run without one.
 */
export function backUpBefore7b(db: Database.Database, filePath: string): string | null {
  const hasTables = db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '_migrations'`).get();
  if (!hasTables) return null;
  if (db.prepare('SELECT 1 FROM _migrations WHERE id = ?').get(BACKED_UP_MIGRATION)) return null;

  const backupPath = backupPathFor(filePath);
  const partial = `${backupPath}.tmp`;
  fs.rmSync(partial, { force: true });
  // Unlike copying the file, this includes changes still in the -wal file.
  db.prepare('VACUUM INTO ?').run(partial);
  fs.renameSync(partial, backupPath);
  return backupPath;
}

export function openDatabase(filePath: string, migrationsDir: string): Database.Database {
  const db = new Database(filePath);
  try {
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    const backup = backUpBefore7b(db, filePath);
    if (backup) console.log(`Saved a copy of the database before updating it: ${backup}`);
    runMigrations(db, migrationsDir);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
