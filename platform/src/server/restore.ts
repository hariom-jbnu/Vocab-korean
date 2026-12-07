/**
 * npm run restore -- <backup file>
 *
 * Puts a backup back in place. Stop the server first. The current database
 * is kept next to it as vocab.db.before-restore-<time>, so a restore can be
 * undone by hand.
 */
import Database from 'better-sqlite3';
import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { command } from './cli';
import { loadConfig } from './config';
import { stampOf, syncMedia } from './services/backup';

const config = loadConfig();
const args = process.argv.slice(2);
const force = args.includes('--force');
const source = args.find((a) => !a.startsWith('--'));

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

if (!source) fail(`Usage: ${command('restore')} <backup file>   (see ${command('backup')} --list)`);
const file = resolve(source);
if (!existsSync(file)) fail(`No such file: ${file}`);

// 1. Refuse while the server is running (it would keep writing to the old file).
const running = await fetch(`http://127.0.0.1:${config.apiPort}/api/health`, { signal: AbortSignal.timeout(1000) }).then(
  (r) => r.ok,
  () => false,
);
if (running && !force) fail(`The server is running on port ${config.apiPort}. Stop it first (or pass --force).`);

// 2. Copy the backup next to the database first: the source may sit on a
//    read-only disk or mount, where SQLite cannot open a WAL-mode file.
const stamp = stampOf(new Date());
mkdirSync(dirname(config.dbFile), { recursive: true });
const staged = `${config.dbFile}.restoring-${stamp}`;
copyFileSync(file, staged);
const discard = () => {
  for (const suffix of ['', '-wal', '-shm']) rmSync(staged + suffix, { force: true });
};

// 3. The copy must be a healthy SQLite database.
try {
  const probe = new Database(staged, { fileMustExist: true });
  const check = probe.pragma('integrity_check', { simple: true });
  probe.close();
  if (check !== 'ok') {
    discard();
    fail(`The backup failed its integrity check: ${String(check)}`);
  }
} catch (e) {
  discard();
  fail(`Not a readable database: ${(e as Error).message}`);
}

// 4. Keep the current database, then put the checked copy in place.
for (const suffix of ['', '-wal', '-shm']) {
  const current = config.dbFile + suffix;
  if (existsSync(current)) renameSync(current, `${current}.before-restore-${stamp}`);
}
renameSync(staged, config.dbFile);

// 5. Bring back uploaded files: from the media folder next to the backup file
//    (a copied backup folder brings its own), else from the backup folder.
const besideFile = join(dirname(file), 'media');
const media = await syncMedia(existsSync(besideFile) ? besideFile : join(config.backupDir, 'media'), config.mediaDir);

console.log(`Restored ${file}`);
console.log(`Previous database kept as ${config.dbFile}.before-restore-${stamp}`);
console.log(`Media: ${media.copied} file(s) brought back.`);
