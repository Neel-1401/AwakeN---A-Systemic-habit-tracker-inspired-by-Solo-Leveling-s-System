import type Database from 'better-sqlite3';

/**
 * Counts changes to calendar items, so the window reloads them only when something changed. The
 * triggers are temporary (they live in this connection, not in the file) and catch every write,
 * whether it came from an edit, a tick or a sync. Returns the current count.
 */
export function watchEventChanges(db: Database.Database): () => number {
  let version = 0;
  db.function('noteEventChange', () => {
    version += 1;
    return null;
  });
  for (const table of ['events', 'event_completions']) {
    for (const change of ['INSERT', 'UPDATE', 'DELETE']) {
      db.exec(
        `CREATE TEMP TRIGGER watch_${table}_${change} AFTER ${change} ON main.${table}
         BEGIN SELECT noteEventChange(); END`,
      );
    }
  }
  return () => version;
}
