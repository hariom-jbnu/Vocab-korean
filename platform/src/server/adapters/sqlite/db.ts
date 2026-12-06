import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as schema from './schema';

export type Db = ReturnType<typeof drizzle<typeof schema>>;
export type Sqlite = Database.Database;

const MIGRATIONS = fileURLToPath(new URL('../../../../drizzle', import.meta.url));

/**
 * Settings for SQLite as a server database (see RESEARCH.md, "SQLite in production"):
 * - WAL lets readers and the writer work at the same time.
 * - synchronous=NORMAL is safe in WAL mode (a power cut can lose the last
 *   transaction, never corrupt the file) and much faster than FULL.
 * - busy_timeout waits for a lock instead of failing at once.
 */
export const PRAGMAS = ['journal_mode = WAL', 'synchronous = NORMAL', 'busy_timeout = 5000', 'foreign_keys = ON', 'cache_size = -20000', 'temp_store = MEMORY'];

/** Open (or create) the SQLite file and bring its tables up to date. Use ':memory:' in tests. */
export function openDatabase(file: string): { db: Db; sqlite: Sqlite; close: () => void } {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const sqlite = new Database(file);
  for (const p of PRAGMAS) sqlite.pragma(p);
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS });
  return {
    db,
    sqlite,
    close: () => {
      if (!sqlite.open) return;
      // Fold the WAL back in so the .db file alone is a complete copy.
      if (file !== ':memory:') sqlite.pragma('wal_checkpoint(TRUNCATE)');
      sqlite.close();
    },
  };
}
