/**
 * The server the browser tests run against: the production build (the
 * bundled dist/server/*.js, exactly what `npm start` and Docker run) on a
 * fresh, seeded database in a temporary folder, so every run starts the same.
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dataDir = mkdtempSync(join(tmpdir(), 'vocab-e2e-'));
const env = { ...process.env, DATA_DIR: dataDir, NODE_ENV: 'production', LOG_LEVEL: 'warn', API_PORT: process.env.E2E_PORT ?? '8799', HOUSEKEEPING_MINUTES: '0' };
const node = process.execPath;

const seeded = spawnSync(node, ['dist/server/seed.js'], { env, stdio: 'inherit' });
if (seeded.status !== 0) process.exit(seeded.status ?? 1);

const server = spawn(node, ['--enable-source-maps', 'dist/server/index.js'], { env, stdio: 'inherit' });
const stop = () => {
  server.kill('SIGTERM');
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
server.on('exit', (code) => {
  rmSync(dataDir, { recursive: true, force: true });
  process.exit(code ?? 0);
});
