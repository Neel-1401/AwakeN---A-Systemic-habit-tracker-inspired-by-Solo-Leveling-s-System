import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { runMigrations } from './migrate';

/** The migration that also makes the next Google sync a full one (Phase 7b). */
const BACKED_UP_MIGRATION = '0007_event_days.sql';

export const backupPathFor = (filePath: string): string =>
  path.join(path.dirname(filePath), `${path.basename(filePath, '.db')}-backup-before-7b.db`);

/** The copy made the first time the installed app opens a database (Phase 8d). */
export const installBackupPathFor = (filePath: string): string =>
  path.join(path.dirname(filePath), `${path.basename(filePath, '.db')}-backup-before-install.db`);

const hasTables = (db: Database.Database): boolean =>
  db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '_migrations'`).get() !== undefined;

function saveCopy(db: Database.Database, copyPath: string): string {
  const partial = `${copyPath}.tmp`;
  fs.rmSync(partial, { force: true });
  // Unlike copying the file, this includes changes still in the -wal file.
  db.prepare('VACUUM INTO ?').run(partial);
  fs.renameSync(partial, copyPath);
  return copyPath;
}

/** Once: null if there's already a copy, or the database is new. Throws if the copy can't be saved. */
export function backUpBeforeInstall(db: Database.Database, filePath: string): string | null {
  const copyPath = installBackupPathFor(filePath);
  return !hasTables(db) || fs.existsSync(copyPath) ? null : saveCopy(db, copyPath);
}

/**
 * Saves a copy of an existing database next to it before migration 0007 touches it. Returns its
 * path, or null when there's nothing to save. If the copy fails this throws, so the migration
 * doesn't run without one.
 */
export function backUpBefore7b(db: Database.Database, filePath: string): string | null {
  if (!hasTables(db)) return null;
  if (db.prepare('SELECT 1 FROM _migrations WHERE id = ?').get(BACKED_UP_MIGRATION)) return null;
  return saveCopy(db, backupPathFor(filePath));
}

export function openDatabase(
  filePath: string,
  migrationsDir: string,
  { installed = false }: { installed?: boolean } = {},
): Database.Database {
  const db = new Database(filePath);
  try {
    // Before anything else touches it.
    if (installed) backUpBeforeInstall(db, filePath);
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
