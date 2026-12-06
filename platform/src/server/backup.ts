/**
 * npm run backup            take a backup now (safe while the server runs)
 * npm run backup -- --list  show the backups that exist
 */
import { command } from './cli';
import { loadConfig } from './config';
import { createContainer } from './container';
import { createLogger } from './logger';

const config = loadConfig();
const log = createLogger({ level: 'warn', format: 'pretty' });
const c = createContainer({ dbFile: config.dbFile, mediaDir: config.mediaDir, backupDir: config.backupDir, backupKeep: config.backupKeep, log });

try {
  if (process.argv.includes('--list')) {
    const all = await c.backups.list();
    if (!all.length) console.log(`No backups yet in ${config.backupDir}.`);
    for (const b of all) console.log(`${b.createdAt}  ${(b.bytes / 1024).toFixed(0).padStart(8)} KB  ${b.file}`);
  } else {
    const b = await c.backups.create();
    console.log(`Backup written: ${b.file} (${(b.bytes / 1024).toFixed(0)} KB)`);
    console.log(`Media: ${b.media.copied} new file(s) copied, ${b.media.skipped} already there.`);
    if (b.removed.length) console.log(`Removed ${b.removed.length} old backup(s); keeping the newest ${config.backupKeep}.`);
    console.log(`Restore (with the server stopped): ${command('restore')} ${b.file}`);
  }
} finally {
  c.close();
}
