/** Delete the local database and uploaded files. Backups are kept. */
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { command } from './cli';
import { loadConfig } from './config';

const { dataDir, dbFile, mediaDir, backupDir } = loadConfig();
const dbName = basename(dbFile);
const files = existsSync(dirname(dbFile)) ? readdirSync(dirname(dbFile)) : [];
for (const name of files) {
  if (name === dbName || name.startsWith(`${dbName}-`)) rmSync(join(dirname(dbFile), name), { force: true });
}
rmSync(mediaDir, { recursive: true, force: true });
console.log(`Removed the database and uploads in ${dataDir} (backups in ${backupDir} are kept).`);
console.log(`Run "${command('seed')}" to add the sample decks again.`);
