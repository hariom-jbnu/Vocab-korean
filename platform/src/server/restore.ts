/**
 * npm run restore -- <backup file>
 *
 * Puts a backup back in place. Stop the server first. The current database
 * is kept next to it as vocab.db.before-restore-<time>, so a restore can be
 * undone by hand.
 */
import Database from 'better-sqlite3';
import { copyFileSync, existsSync, renameSync } from 'node:fs';
import { join, resolve } from 'node:path';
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

if (!source) fail('Usage: npm run restore -- <backup file>   (see npm run backup -- --list)');
const file = resolve(source);
if (!existsSync(file)) fail(`No such file: ${file}`);

// 1. The backup must be a healthy SQLite database.
try {
  const probe = new Database(file, { readonly: true, fileMustExist: true });
  const check = probe.pragma('integrity_check', { simple: true });
  probe.close();
  if (check !== 'ok') fail(`The backup failed its integrity check: ${String(check)}`);
} catch (e) {
  fail(`Not a readable database: ${(e as Error).message}`);
}

// 2. Refuse while the server is running (it would keep writing to the old file).
const running = await fetch(`http://127.0.0.1:${config.apiPort}/api/health`, { signal: AbortSignal.timeout(1000) }).then(
  (r) => r.ok,
  () => false
);
if (running && !force) fail(`The server is running on port ${config.apiPort}. Stop it first (or pass --force).`);

// 3. Keep the current database, then put the backup in place.
const stamp = stampOf(new Date());
for (const suffix of ['', '-wal', '-shm']) {
  const current = config.dbFile + suffix;
  if (existsSync(current)) renameSync(current, `${current}.before-restore-${stamp}`);
}
copyFileSync(file, config.dbFile);

// 4. Bring back uploaded files the backup knows about.
const media = await syncMedia(join(config.backupDir, 'media'), config.mediaDir);

console.log(`Restored ${file}`);
console.log(`Previous database kept as ${config.dbFile}.before-restore-${stamp}`);
console.log(`Media: ${media.copied} file(s) brought back.`);
