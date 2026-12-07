/**
 * Start the API server. In production mode it also serves the built website
 * from dist/web, so one process runs everything. Run it with tsx (npm run dev:api)
 * or as the bundled dist/server/index.js (npm run build, then npm start).
 */
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import type { Context } from 'hono';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ConfigError, loadConfig } from './config';
import { createContainer } from './container';
import { createApp } from './http/app';
import { renderPage } from './http/page';
import { createLogger } from './logger';
import { WEB_DIR } from './paths';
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
    publicUrl: config.publicUrl,
    backupDir: config.backupDir,
    backupKeep: config.backupKeep,
    mediaQuotaBytes: config.mediaQuotaBytes,
    log,
  });
  if (config.googleProvider === 'google') log.warn('GOOGLE_PROVIDER=google: the real Google adapter is not built yet, so the local pretend-Google page is used.');
  const app = createApp(container, {
    secureCookies: config.secureCookies,
    trustProxy: config.trustProxy,
    publicUrl: config.publicUrl,
    metricsToken: config.metricsToken,
    processMetrics: true,
  });
  if (config.metricsToken) log.info('metrics on at /metrics (Bearer token)');

  if (config.production) {
    const index = join(WEB_DIR, 'index.html');
    if (!existsSync(index)) {
      log.fatal({ looked: index }, 'No built website found. Run "npm run build" first.');
      process.exit(1);
    }
    // The page itself, with the site settings and (on deck links) a deck preload; see http/page.ts.
    // It must be checked on every visit, or an update never arrives.
    const html = readFileSync(index, 'utf8');
    const page = (ctx: Context) => {
      ctx.header('Cache-Control', 'no-cache');
      return ctx.html(renderPage(html, { host: ctx.req.header('host') ?? '', path: ctx.req.path, baseDomain: container.baseDomain, google: container.google.kind }));
    };
    app.get('/', page);
    app.get('/index.html', page);
    // Hashed file names never change, so browsers may cache them for a year. The build made .br and .gz copies (vite.config.ts).
    app.use('/assets/*', serveStatic({ root: WEB_DIR, precompressed: true, onFound: (_path, ctx) => ctx.header('Cache-Control', 'public, max-age=31536000, immutable') }));
    // The service worker and its manifest must be checked on every visit too.
    for (const path of ['/sw.js', '/manifest.webmanifest']) app.use(path, serveStatic({ root: WEB_DIR, onFound: (_path, ctx) => ctx.header('Cache-Control', 'no-cache') }));
    app.use('*', serveStatic({ root: WEB_DIR }));
    // Any other page is handled by the website's router.
    app.get('*', page);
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
