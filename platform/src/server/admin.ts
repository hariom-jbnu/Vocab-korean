/**
 * npm run admin -- list                 show admin accounts
 * npm run admin -- promote <username>   make an account an admin
 * npm run admin -- demote <username>    make an admin a learner again
 *
 * In Docker: docker compose exec app node dist/server/admin.js promote <username>
 */
import { loadConfig } from './config';
import { createContainer } from './container';
import { adminCommand } from './services/admins';

const config = loadConfig();
const c = createContainer({ dbFile: config.dbFile, mediaDir: config.mediaDir });
try {
  const result = await adminCommand(c.stores.users, process.argv.slice(2));
  for (const line of result.lines) (result.ok ? console.log : console.error)(line);
  process.exitCode = result.ok ? 0 : 1;
} finally {
  c.close();
}
