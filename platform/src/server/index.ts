/**
 * Start the API server. In production mode it also serves the built website
 * from dist/web, so one process runs everything.
 */
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { existsSync, readFileSync } from 'node:fs';
import { ConfigError, loadConfig } from './config';
import { createContainer } from './container';
import { createApp } from './http/app';
import { createLogger } from './logger';
import { APP_VERSION } from './version';

function start() {
  let config;
  try {
    config = loadConfig();
  } catch (e) {
    if (e instanceof ConfigError) {
      console.error(e.message);
      process.exit(1);
    }
    throw e;
  }

  const log = createLogger({ level: config.logLevel, format: config.logFormat });
  const container = createContainer({
    dbFile: config.dbFile,
    mediaDir: config.mediaDir,
    baseDomain: config.baseDomain,
    backupDir: config.backupDir,
    backupKeep: config.backupKeep,
    log,
  });
  if (config.googleProvider === 'google') log.warn('GOOGLE_PROVIDER=google: the real Google adapter is not built yet, so the local pretend-Google page is used.');
  const app = createApp(container, { secureCookies: config.secureCookies, trustProxy: config.trustProxy, publicUrl: config.publicUrl });

  if (config.production) {
    const index = 'dist/web/index.html';
    if (!existsSync(index)) {
      log.fatal('No built website found. Run "npm run build" first.');
      process.exit(1);
    }
    // Hashed file names never change, so browsers may cache them for a year.
    app.use('/assets/*', serveStatic({ root: './dist/web', onFound: (_path, ctx) => ctx.header('Cache-Control', 'public, max-age=31536000, immutable') }));
    app.use('*', serveStatic({ root: './dist/web' }));
    // Any other page is handled by the website's router.
    const html = readFileSync(index, 'utf8');
    app.get('*', (ctx) => ctx.html(html));
  }

  const stopHousekeeping = config.housekeepingMinutes > 0 ? container.housekeeping.start(config.housekeepingMinutes * 60_000) : () => {};

  const server = serve({ fetch: app.fetch, port: config.apiPort, hostname: config.host }, ({ port }) => {
    log.info({ port, host: config.host, dataDir: config.dataDir, version: APP_VERSION, env: config.env }, `API ready on http://localhost:${port}`);
    if (config.production) log.info(`Open http://localhost:${port}`);
  });

  // Finish requests in flight, then close the database cleanly (folds the WAL back in).
  let stopping = false;
  const stop = (signal: string) => {
    if (stopping) return;
    stopping = true;
    log.info({ signal }, 'shutting down');
    stopHousekeeping();
    const force = setTimeout(() => {
      log.warn('requests still open after 10 s; closing anyway');
      container.close();
      process.exit(1);
    }, 10_000);
    force.unref();
    server.close(() => {
      container.close();
      log.info('stopped');
      process.exit(0);
    });
  };
  process.on('SIGINT', () => stop('SIGINT'));
  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('unhandledRejection', (err) => log.error({ err }, 'unhandled promise rejection'));
}

start();
