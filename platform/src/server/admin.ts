/**
 * npm run admin -- list                 show admin accounts
 * npm run admin -- promote <username>   make an account an admin
 * npm run admin -- demote <username>    make an admin a learner again
 * npm run admin -- reset-link <username> one-time link to set a new password
 *
 * In Docker: docker compose exec app node dist/server/admin.js promote <username>
 */
import { loadConfig } from './config';
import { createContainer } from './container';
import { adminCommand } from './services/admins';

const config = loadConfig();
const c = createContainer({ dbFile: config.dbFile, mediaDir: config.mediaDir, publicUrl: config.publicUrl });
try {
  const result = await adminCommand(c.stores.users, process.argv.slice(2), c.recovery);
  for (const line of result.lines) (result.ok ? console.log : console.error)(line);
  process.exitCode = result.ok ? 0 : 1;
} finally {
  c.close();
}
