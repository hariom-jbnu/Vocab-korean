/**
 * HTTP API (Hono). Routes only parse input, call a service and shape the
 * answer; the rules live in services/ and core/.
 */
import { Hono, type Context } from 'hono';
import { getConnInfo } from '@hono/node-server/conninfo';
import { bodyLimit } from 'hono/body-limit';
import { compress } from 'hono/compress';
import { etag } from 'hono/etag';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { csrf } from 'hono/csrf';
import { HTTPException } from 'hono/http-exception';
import { requestId, type RequestIdVariables } from 'hono/request-id';
import { secureHeaders } from 'hono/secure-headers';
import { randomBytes, randomUUID } from 'node:crypto';
import { codeProblem, normalizeCode } from '../../core/code';
import { slugFromHost } from '../../core/tenant';
import { deviceLabel } from '../../core/device';
import { SKILL_MODES, type SkillMode, type User } from '../../core/types';
import type { Container } from '../container';
import { AccountError } from '../services/account';
import { AuthError } from '../services/auth';
import { RecoveryError } from '../services/recovery';
import { DeckError, parseOrThrow } from '../services/decks';
import { cardMediaSchema, cardTextSchema, credentialsSchema, passwordChangeSchema, renameSchema, reportSchema, resetCheckSchema, resetLinkSchema, resetPasswordSchema, statusSchema } from './schemas';
import { buildOpenApi } from './openapi';
import { ModerationError } from '../services/moderation';
import { MediaRejectedError } from '../ports';
import { APP_VERSION } from '../version';
import { createMetrics, tokenMatches } from '../metrics';

export const SESSION_COOKIE = 'vp_session';
const STATE_COOKIE = 'vp_oauth_state';

type Env = { Variables: { user: User | null } & RequestIdVariables };

export interface AppOptions {
  /** Mark cookies Secure and send HSTS (set when serving over https). */
  secureCookies?: boolean;
  /** Read the caller's address from X-Forwarded-For. Only behind a proxy you run: anyone can send that header. */
  trustProxy?: boolean;
  /** The public address (e.g. https://vocab.example.com), also accepted as a form origin behind a proxy. */
  publicUrl?: string;
  /** Serve Prometheus metrics at /metrics to callers sending this as a Bearer token. Unset: /metrics is not found. */
  metricsToken?: string;
  /** Add Node process metrics (memory, CPU, event loop). The server turns this on; tests leave it off. */
  processMetrics?: boolean;
}

/** JSON bodies: a 2,000-card deck with examples in Korean and Hindi is about 1 to 2 MB. */
export const JSON_BODY_LIMIT = 4 * 1024 * 1024;
/** Uploads: the largest allowed media file is 5 MB, plus form overhead. */
export const UPLOAD_BODY_LIMIT = 6 * 1024 * 1024;
/** Anki collections (text only; the website leaves audio out before sending). */
export const IMPORT_BODY_LIMIT = 64 * 1024 * 1024;
const IMPORT_PATH = '/api/studio/import/anki';
/** Imported audio and pictures arrive in batches; the website keeps each under 24 MB. */
export const MEDIA_BATCH_BODY_LIMIT = 32 * 1024 * 1024;
const MEDIA_IMPORT_PATH = '/api/studio/import/media';

/** Content Security Policy: only our own scripts; media and images may also be blob:/data: URLs. */
export const CSP = {
  defaultSrc: ["'self'"],
  scriptSrc: ["'self'"],
  styleSrc: ["'self'", "'unsafe-inline'"],
  imgSrc: ["'self'", 'data:', 'blob:'],
  mediaSrc: ["'self'", 'data:', 'blob:'],
  fontSrc: ["'self'", 'data:'],
  connectSrc: ["'self'"],
  objectSrc: ["'none'"],
  baseUri: ["'self'"],
  formAction: ["'self'"],
  frameAncestors: ["'self'"],
};

export function createApp(c: Container, opts: AppOptions = {}) {
  const app = new Hono<Env>();
  const log = c.log;
  const metrics = createMetrics({
    version: APP_VERSION,
    processMetrics: opts.processMetrics,
    stats: {
      site: () => c.maintenance.stats(new Date()),
      lastBackupAt: async () => {
        const newest = (await c.backups.list())[0];
        return newest ? new Date(newest.createdAt) : null;
      },
      lastHousekeepingAt: () => c.housekeeping.lastSuccessAt(),
    },
  });
  const publicOrigin = opts.publicUrl ? new URL(opts.publicUrl).origin : undefined;

  /** Hand the browser its session cookie, and note which kind of device it is (for "Signed-in devices"). */
  const setSession = async (ctx: Context<Env>, token: string, expiresAt: Date) => {
    // The session this browser had (a guest's, before signing up or in) ends, so its token cannot be reused (OWASP: renew the session when access changes).
    const previous = getCookie(ctx, SESSION_COOKIE);
    if (previous && previous !== token) await c.auth.logout(previous);
    setCookie(ctx, SESSION_COOKIE, token, { httpOnly: true, sameSite: 'Lax', path: '/', expires: expiresAt, secure: !!opts.secureCookies });
    await c.auth.labelSession(token, deviceLabel(ctx.req.header('user-agent')));
  };

  /**
   * Address of the caller, for rate limits. The socket address unless we sit
   * behind our own proxy, because X-Forwarded-For is easy to fake.
   */
  const clientKey = (ctx: Context<Env>) => {
    if (opts.trustProxy) {
      const forwarded = ctx.req.header('x-forwarded-for')?.split(',')[0].trim() || ctx.req.header('x-real-ip');
      if (forwarded) return forwarded;
    }
    try {
      return getConnInfo(ctx).remote.address ?? 'local';
    } catch {
      return 'local'; // in-process requests (tests) have no socket
    }
  };

  /* ---------------- Cross-cutting middleware ---------------- */

  // Every request gets an id (or keeps a sane one from the caller); it is sent back and logged.
  app.use('*', requestId({ generator: () => randomUUID() }));
  // Count and time every request (see metrics.ts).
  app.use('*', metrics.middleware);

  // One log line per request: method, path, status, time.
  app.use('*', async (ctx, next) => {
    const started = performance.now();
    await next();
    const status = ctx.res.status;
    const line = { reqId: ctx.get('requestId'), method: ctx.req.method, path: ctx.req.path, status, ms: Math.round(performance.now() - started) };
    if (status >= 500) log.error(line, 'request failed');
    else if (ctx.req.path === '/api/health' || ctx.req.path === '/api/ready' || ctx.req.path === '/metrics') log.debug(line, 'request');
    else log.info(line, 'request');
  });

  app.use(
    '*',
    secureHeaders({
      contentSecurityPolicy: CSP,
      strictTransportSecurity: opts.secureCookies ? 'max-age=15552000; includeSubDomains' : false,
      referrerPolicy: 'strict-origin-when-cross-origin',
    }),
  );

  // Form posts (the pretend-Google page, uploads) must come from our own pages.
  app.use(
    '/api/*',
    csrf({
      origin: (origin, ctx) => {
        if (publicOrigin && origin === publicOrigin) return true;
        try {
          return new URL(origin).host === (ctx.req.header('host') ?? new URL(ctx.req.url).host);
        } catch {
          return false;
        }
      },
    }),
  );

  // gzip text and JSON over 1 KB: the 2,000-word deck shrinks from about 1 MB to under 200 KB.
  app.use('*', compress());
  // Decks and creator pages change rarely: an ETag lets browsers revalidate without downloading again.
  app.use('/api/decks/code/*', etag());
  app.use('/api/creators/*', etag());

  const tooBig = (ctx: Context<Env>) => ctx.json({ error: 'That is too much data for one request.' }, 413);
  const jsonLimit = bodyLimit({ maxSize: JSON_BODY_LIMIT, onError: tooBig });
  const uploadLimit = bodyLimit({ maxSize: UPLOAD_BODY_LIMIT, onError: tooBig });
  const importLimit = bodyLimit({ maxSize: IMPORT_BODY_LIMIT, onError: (ctx) => ctx.json({ error: 'This Anki deck is too large to import (over 64 MB of text).' }, 413) });
  const mediaLimit = bodyLimit({ maxSize: MEDIA_BATCH_BODY_LIMIT, onError: (ctx) => ctx.json({ error: 'Too many files in one request. Send fewer at a time.' }, 413) });
  app.use('/api/*', (ctx, next) => {
    if (ctx.req.path === '/api/media') return uploadLimit(ctx, next);
    if (ctx.req.path === IMPORT_PATH) return importLimit(ctx, next);
    if (ctx.req.path === MEDIA_IMPORT_PATH) return mediaLimit(ctx, next);
    return jsonLimit(ctx, next);
  });

  /** The signed-in user, or a new guest so learners never hit a sign-up wall. */
  async function userOrGuest(ctx: Context<Env>): Promise<User> {
    const user = ctx.get('user');
    if (user) return user;
    const s = await c.auth.startGuest();
    await setSession(ctx, s.token, s.expiresAt);
    ctx.set('user', s.user);
    metrics.authEvent('guest_started');
    return s.user;
  }

  function member(ctx: Context<Env>): User {
    const user = ctx.get('user');
    if (!user || user.kind !== 'member') throw new HTTPException(401, { message: 'Sign in first.' });
    return user;
  }

  function admin(ctx: Context<Env>): User {
    const user = member(ctx);
    if (user.role !== 'admin') throw new HTTPException(403, { message: 'Admins only.' });
    return user;
  }

  app.onError((err, ctx) => {
    if (err instanceof HTTPException) return ctx.json({ error: err.message }, err.status);
    if (err instanceof DeckError || err instanceof AuthError || err instanceof ModerationError || err instanceof AccountError || err instanceof RecoveryError) {
      if ((err instanceof DeckError || err instanceof AccountError) && err.retryAfterMs) ctx.header('Retry-After', String(Math.ceil(err.retryAfterMs / 1000)));
      return ctx.json({ error: err.message }, err.status);
    }
    if (err instanceof MediaRejectedError) return ctx.json({ error: err.message }, 400);
    const reqId = ctx.get('requestId');
    log.error({ err, reqId, method: ctx.req.method, path: ctx.req.path }, 'unhandled error');
    return ctx.json({ error: 'Something went wrong on the server.', requestId: reqId }, 500);
  });

  // Load the user behind the session cookie on every API call.
  app.use('/api/*', async (ctx, next) => {
    const token = getCookie(ctx, SESSION_COOKIE);
    ctx.set('user', token ? await c.auth.getUser(token) : null);
    await next();
  });

  const startedAt = Date.now();

  /**
   * Prometheus metrics for the operator. Off unless METRICS_TOKEN is set; then
   * only callers sending it as a Bearer token get them.
   */
  app.get('/metrics', async (ctx) => {
    if (!opts.metricsToken) return ctx.json({ error: 'Not found.' }, 404);
    const given = /^Bearer\s+(\S+)$/i.exec(ctx.req.header('authorization') ?? '')?.[1];
    if (!tokenMatches(given, opts.metricsToken)) {
      ctx.header('WWW-Authenticate', 'Bearer realm="metrics"');
      return ctx.json({ error: 'Send the metrics token as a Bearer token.' }, 401);
    }
    return ctx.body(await metrics.render(), 200, { 'Content-Type': metrics.contentType, 'Cache-Control': 'no-store' });
  });

  /** Liveness: the process answers. */
  app.get('/api/health', (ctx) => ctx.json({ ok: true, version: APP_VERSION, uptimeS: Math.round((Date.now() - startedAt) / 1000) }));

  /** Readiness: the database answers too. 503 tells a load balancer to wait. */
  app.get('/api/ready', async (ctx) => {
    try {
      await c.maintenance.ping();
      return ctx.json({ ok: true, checks: { database: 'ok' } });
    } catch (err) {
      log.error({ err }, 'readiness check failed');
      return ctx.json({ ok: false, checks: { database: 'failing' } }, 503);
    }
  });

  /** The API described as OpenAPI 3.1 (built once; the API reference page reads it). */
  const openApi = JSON.stringify(buildOpenApi(APP_VERSION));
  app.get('/api/openapi.json', (ctx) => ctx.body(openApi, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=300' }));

  /** Settings the website needs, plus the creator subdomain this request came in on. */
  app.get('/api/config', (ctx) => ctx.json({ baseDomain: c.baseDomain, google: c.google.kind, tenant: slugFromHost(ctx.req.header('host') ?? '', c.baseDomain) }));

  /* ---------------- Auth ---------------- */

  app.get('/api/me', async (ctx) => {
    const user = ctx.get('user');
    const creator = user && user.kind === 'member' ? await c.stores.creators.getByOwner(user.id) : null;
    return ctx.json({ user, creator });
  });

  /** "My learning". A visitor without a session gets an empty view (no guest account is made just to look). */
  app.get('/api/me/dashboard', async (ctx) => {
    const tz = Number(ctx.req.query('tz') ?? 0);
    const user = ctx.get('user');
    return ctx.json(user ? await c.dashboard.get(user, tz) : await c.dashboard.empty(tz));
  });

  app.get('/api/me/settings', async (ctx) => ctx.json({ settings: await c.dashboard.settings(await userOrGuest(ctx)) }));

  app.patch('/api/me/settings', async (ctx) => {
    const user = await userOrGuest(ctx);
    return ctx.json({ settings: await c.dashboard.updateSettings(user, await ctx.req.json().catch(() => ({}))) });
  });

  /* ---------------- Your data ---------------- */

  /** Everything stored about this account, as one JSON file. */
  app.get('/api/me/export', async (ctx) => {
    const user = ctx.get('user');
    if (!user) throw new HTTPException(401, { message: 'Nothing is stored for this browser yet.' });
    const data = await c.account.exportData(user);
    return ctx.body(JSON.stringify(data, null, 2), 200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="vocab-my-data-${data.exportedAt.slice(0, 10)}.json"`,
      'Cache-Control': 'no-store',
    });
  });

  /* ---------------- Account security ---------------- */

  app.patch('/api/me', async (ctx) => {
    const body = parseOrThrow(renameSchema, await ctx.req.json().catch(() => ({})));
    return ctx.json({ user: await c.auth.rename(member(ctx), body.displayName) });
  });

  /** Change the password: every other browser is signed out and this one gets a new session. */
  app.post('/api/me/password', async (ctx) => {
    const user = member(ctx);
    const limit = await c.limiter.hit(`password:${user.id}`, 10, 15 * 60 * 1000);
    if (!limit.ok) throw new HTTPException(429, { message: 'Too many tries. Wait a few minutes.' });
    const body = parseOrThrow(passwordChangeSchema, await ctx.req.json().catch(() => ({})));
    const { session, ended } = await c.auth.changePassword(user, body);
    metrics.authEvent('password_changed');
    await setSession(ctx, session.token, session.expiresAt);
    return ctx.json({ user: session.user, ended });
  });

  /** Browsers signed in to this account. */
  app.get('/api/me/sessions', async (ctx) => {
    const user = member(ctx);
    return ctx.json({ sessions: await c.auth.sessions(user, getCookie(ctx, SESSION_COOKIE) ?? '') });
  });

  /** Sign every other browser out. */
  app.delete('/api/me/sessions', async (ctx) => {
    const user = member(ctx);
    return ctx.json({ ended: await c.auth.endOtherSessions(user, getCookie(ctx, SESSION_COOKIE) ?? '') });
  });

  /** Sign one other browser out. */
  app.delete('/api/me/sessions/:id', async (ctx) => {
    const user = member(ctx);
    if (!(await c.auth.endSession(user, getCookie(ctx, SESSION_COOKIE) ?? '', ctx.req.param('id'))))
      throw new HTTPException(404, { message: 'That device is not signed in (or it is this one: use Sign out).' });
    return ctx.json({ ok: true });
  });

  /** Delete this account and everything it owns. The browser is signed out. */
  app.delete('/api/me', async (ctx) => {
    const user = ctx.get('user');
    if (!user) throw new HTTPException(401, { message: 'Nothing is stored for this browser yet.' });
    const { files } = await c.account.deleteAccount(user, await ctx.req.json().catch(() => ({})));
    metrics.authEvent('account_deleted');
    deleteCookie(ctx, SESSION_COOKIE, { path: '/' });
    return ctx.json({ ok: true, files });
  });

  app.post('/api/auth/guest', async (ctx) => {
    const user = await userOrGuest(ctx);
    return ctx.json({ user });
  });

  app.post('/api/auth/register', async (ctx) => {
    const limit = await c.limiter.hit(`register:${clientKey(ctx)}`, 20, 60 * 60 * 1000);
    if (!limit.ok) throw new HTTPException(429, { message: 'Too many sign-ups from here. Try again later.' });
    const body = parseOrThrow(credentialsSchema, await ctx.req.json().catch(() => ({})));
    const s = await c.auth.register(body, ctx.get('user')?.id);
    metrics.authEvent('sign_up');
    await setSession(ctx, s.token, s.expiresAt);
    return ctx.json({ user: s.user });
  });

  app.post('/api/auth/login', async (ctx) => {
    const limit = await c.limiter.hit(`login:${clientKey(ctx)}`, 30, 15 * 60 * 1000);
    if (!limit.ok) throw new HTTPException(429, { message: 'Too many tries. Wait a few minutes.' });
    const body = parseOrThrow(credentialsSchema, await ctx.req.json().catch(() => ({})));
    const s = await c.auth.login(body, ctx.get('user')?.id).catch((err: unknown) => {
      if (err instanceof AuthError && err.status === 401) metrics.authEvent('sign_in_failed');
      throw err;
    });
    metrics.authEvent('sign_in');
    await setSession(ctx, s.token, s.expiresAt);
    return ctx.json({ user: s.user });
  });

  /*
   * Forgotten passwords: an admin makes a one-time link and hands it over.
   * The link's page asks whose it is, then sets the new password. Nobody is
   * signed in by it, and every session of the account ends.
   */
  app.post('/api/auth/reset/check', async (ctx) => {
    const limit = await c.limiter.hit(`reset:${clientKey(ctx)}`, 30, 15 * 60 * 1000);
    if (!limit.ok) throw new HTTPException(429, { message: 'Too many tries. Wait a few minutes.' });
    const body = parseOrThrow(resetCheckSchema, await ctx.req.json().catch(() => ({})));
    return ctx.json(await c.recovery.check(body.token));
  });

  app.post('/api/auth/reset', async (ctx) => {
    const limit = await c.limiter.hit(`reset:${clientKey(ctx)}`, 30, 15 * 60 * 1000);
    if (!limit.ok) throw new HTTPException(429, { message: 'Too many tries. Wait a few minutes.' });
    const body = parseOrThrow(resetPasswordSchema, await ctx.req.json().catch(() => ({})));
    const done = await c.recovery.redeem(body.token, body.password);
    metrics.authEvent('password_reset');
    // If this browser was signed in to that account, its session has just ended too.
    const token = getCookie(ctx, SESSION_COOKIE);
    if (token && ctx.get('user')?.username === done.username) deleteCookie(ctx, SESSION_COOKIE, { path: '/' });
    return ctx.json(done);
  });

  app.post('/api/auth/logout', async (ctx) => {
    const token = getCookie(ctx, SESSION_COOKIE);
    if (token) await c.auth.logout(token);
    deleteCookie(ctx, SESSION_COOKIE, { path: '/' });
    return ctx.json({ ok: true });
  });

  const safeNext = (next: string | undefined) => (next && next.startsWith('/') && !next.startsWith('//') ? next : '/studio');

  app.get('/api/auth/google/start', (ctx) => {
    const state = `${randomBytes(16).toString('base64url')}.${encodeURIComponent(safeNext(ctx.req.query('next')))}`;
    setCookie(ctx, STATE_COOKIE, state, { httpOnly: true, sameSite: 'Lax', path: '/api/auth/google', maxAge: 600, secure: !!opts.secureCookies });
    return ctx.redirect(c.google.authorizeUrl(state));
  });

  async function finishGoogle(ctx: Context<Env>, params: Record<string, string>) {
    const expected = getCookie(ctx, STATE_COOKIE);
    if (!expected || params.state !== expected) throw new HTTPException(400, { message: 'Sign-in expired. Start again.' });
    deleteCookie(ctx, STATE_COOKIE, { path: '/api/auth/google' });
    const profile = await c.google.exchange(params).catch((e: Error) => {
      throw new HTTPException(400, { message: e.message });
    });
    const s = await c.auth.signInWithGoogle(profile, ctx.get('user')?.id);
    metrics.authEvent('google_sign_in');
    await setSession(ctx, s.token, s.expiresAt);
    return ctx.redirect(safeNext(decodeURIComponent(expected.split('.')[1] ?? '')));
  }

  app.get('/api/auth/google/callback', (ctx) => finishGoogle(ctx, ctx.req.query()));

  // The pretend Google page, only when the mock provider is on.
  app.get('/api/auth/google/mock', (ctx) => {
    if (c.google.kind !== 'mock') return ctx.notFound();
    const state = ctx.req.query('state') ?? '';
    const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
    return ctx.html(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Pretend Google sign-in</title>
<style>body{font-family:system-ui,sans-serif;background:#f1f5f9;display:grid;place-items:center;min-height:100vh;margin:0}form{background:#fff;padding:24px;border-radius:12px;box-shadow:0 1px 4px #0002;width:min(360px,90vw)}label{display:block;margin:12px 0 4px;font-size:14px}input{width:100%;box-sizing:border-box;padding:10px;border:1px solid #cbd5e1;border-radius:8px;font-size:16px}button{margin-top:16px;width:100%;padding:10px;border:0;border-radius:8px;background:#2563eb;color:#fff;font-size:16px}p{color:#475569;font-size:13px}</style></head>
<body><form method="post"><h2 style="margin:0">Pretend Google</h2><p>Local test only. No real Google account is used. The same email always signs in to the same account.</p>
<input type="hidden" name="state" value="${esc(state)}"><label>Name</label><input name="name" placeholder="Priya Teacher"><label>Email</label><input name="email" type="email" required placeholder="priya@example.com">
<button>Continue</button></form></body></html>`);
  });

  app.post('/api/auth/google/mock', async (ctx) => {
    if (c.google.kind !== 'mock') return ctx.notFound();
    const form = await ctx.req.parseBody();
    return finishGoogle(ctx, { state: String(form.state ?? ''), email: String(form.email ?? ''), name: String(form.name ?? '') });
  });

  /* ---------------- Practice (guests welcome) ---------------- */

  app.get('/api/decks/code/:code', async (ctx) => {
    const raw = ctx.req.param('code');
    const problem = codeProblem(raw);
    if (problem) return ctx.json({ error: problem }, 400);
    return ctx.json(await c.decks.getForPractice(normalizeCode(raw)));
  });

  app.get('/api/creators/:slug', async (ctx) => ctx.json(await c.decks.getCreatorPage(ctx.req.param('slug').toLowerCase())));

  app.get('/api/progress/:deckId', async (ctx) => {
    const user = await userOrGuest(ctx);
    const skill = ctx.req.query('skill') as SkillMode;
    if (!SKILL_MODES.includes(skill)) return ctx.json({ error: 'Unknown skill.' }, 400);
    const deckId = ctx.req.param('deckId');
    return ctx.json({ progress: await c.progress.load(user, deckId, skill), stats: await c.progress.stats(user, deckId), paused: await c.progress.paused(user, deckId) });
  });

  app.post('/api/progress', async (ctx) => {
    const body: unknown = await ctx.req.json().catch(() => ({}));
    // An answer from a shared device's outbox names its account: never store it under someone else.
    const forUser = body && typeof body === 'object' && 'forUser' in body ? body.forUser : undefined;
    if (forUser !== undefined && forUser !== ctx.get('user')?.id) return ctx.json({ error: 'This answer belongs to another account.', code: 'other-account' }, 409);
    const user = await userOrGuest(ctx);
    const { state, duplicate, leech } = await c.progress.recordAnswer(user, body);
    if (!duplicate) metrics.answer((body as { skill: string }).skill);
    return ctx.json({ state, duplicate, leech });
  });

  /* Paused words: a learner takes a word out of practice (usually one that keeps slipping) and brings it back later. */

  app.get('/api/me/paused', async (ctx) => {
    const user = ctx.get('user');
    return ctx.json({ words: user ? await c.progress.pausedWords(user) : [] });
  });

  app.post('/api/me/paused', async (ctx) => {
    await c.progress.pause(await userOrGuest(ctx), await ctx.req.json().catch(() => ({})));
    return ctx.json({ ok: true });
  });

  app.delete('/api/me/paused/:cardId', async (ctx) => {
    const user = ctx.get('user');
    return ctx.json({ ok: true, resumed: user ? await c.progress.resume(user, ctx.req.param('cardId')) : false });
  });

  app.post('/api/reports', async (ctx) => {
    const user = await userOrGuest(ctx);
    const body = parseOrThrow(reportSchema, await ctx.req.json().catch(() => ({})));
    const r = await c.moderation.report({ ...body, reporterId: user.id, reporterKey: `${user.id}:${clientKey(ctx)}` });
    return ctx.json({ ok: true, status: r.status });
  });

  /* ---------------- Studio (creators) ---------------- */

  app.get('/api/studio/decks', async (ctx) => ctx.json(await c.decks.listMine(member(ctx))));

  app.post('/api/studio/decks', async (ctx) => {
    const deck = await c.decks.create(member(ctx), await ctx.req.json().catch(() => ({})), clientKey(ctx));
    return ctx.json({ deck }, 201);
  });

  app.get('/api/studio/decks/:id', async (ctx) => ctx.json(await c.decks.getForOwner(member(ctx), ctx.req.param('id'))));

  app.patch('/api/studio/decks/:id', async (ctx) => ctx.json({ deck: await c.decks.update(member(ctx), ctx.req.param('id'), await ctx.req.json().catch(() => ({}))) }));

  app.delete('/api/studio/decks/:id', async (ctx) => {
    await c.decks.remove(member(ctx), ctx.req.param('id'));
    return ctx.json({ ok: true });
  });

  app.put('/api/studio/decks/:id/cards', async (ctx) => {
    const body = parseOrThrow(cardTextSchema, await ctx.req.json().catch(() => ({})));
    return ctx.json({ cards: await c.decks.saveCardText(member(ctx), ctx.req.param('id'), body.text) });
  });

  for (const kind of ['audio', 'image'] as const) {
    app.put(`/api/studio/decks/:id/cards/:cardId/${kind}`, async (ctx) => {
      const body = parseOrThrow(cardMediaSchema, await ctx.req.json().catch(() => ({})));
      return ctx.json({ cards: await c.decks.setCardMedia(member(ctx), ctx.req.param('id'), ctx.req.param('cardId'), kind, body.mediaId ?? undefined) });
    });
  }

  app.get('/api/studio/decks/:id/export', async (ctx) => {
    const format = ctx.req.query('format') ?? 'csv';
    if (format !== 'csv' && format !== 'anki') return ctx.json({ error: 'Use format=csv or format=anki.' }, 400);
    const file = await c.decks.exportCards(member(ctx), ctx.req.param('id'), format);
    return ctx.body(file.body, 200, {
      'Content-Type': file.contentType,
      'Content-Disposition': `attachment; filename="${file.fileName}"`,
      'Cache-Control': 'no-store',
    });
  });

  /** An Anki package or collection as the raw request body; answers with preview tables. */
  app.post(IMPORT_PATH, async (ctx) => {
    const user = member(ctx);
    const bytes = new Uint8Array(await ctx.req.arrayBuffer());
    return ctx.json(await c.imports.readAnki(user, bytes, { hadMedia: ctx.req.query('media') === '1' }));
  });

  /** A zip of audio files and pictures named as the deck refers to them; answers with media ids. */
  app.post(MEDIA_IMPORT_PATH, async (ctx) => {
    const user = member(ctx);
    const bytes = new Uint8Array(await ctx.req.arrayBuffer());
    if (!bytes.length) return ctx.json({ error: 'No files were sent.' }, 400);
    return ctx.json(await c.imports.storeMedia(user, bytes));
  });

  app.patch('/api/studio/creator', async (ctx) => ctx.json({ creator: await c.decks.updateCreator(member(ctx), await ctx.req.json().catch(() => ({}))) }));

  /* ---------------- Media ---------------- */

  app.post('/api/media', async (ctx) => {
    const user = member(ctx);
    const limit = await c.limiter.hit(`media:${user.id}`, 60, 60 * 60 * 1000);
    if (!limit.ok) throw new HTTPException(429, { message: 'Too many uploads. Try again later.' });
    const form = await ctx.req.parseBody();
    const file = form.file;
    if (!(file instanceof File)) return ctx.json({ error: 'Choose a file.' }, 400);
    await c.imports.assertQuota(user, file.size);
    const stored = await c.media.put({ bytes: new Uint8Array(await file.arrayBuffer()), mime: file.type, ownerId: user.id });
    return ctx.json(stored, 201);
  });

  app.get('/media/:id', async (ctx) => {
    const file = await c.media.get(ctx.req.param('id'));
    if (!file) return ctx.notFound();
    return ctx.body(file.bytes as Uint8Array<ArrayBuffer>, 200, {
      'Content-Type': file.mime,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    });
  });

  /* ---------------- Moderation (admins) ---------------- */

  app.get('/api/admin/reports', async (ctx) => {
    admin(ctx);
    return ctx.json({ reports: await c.moderation.queue() });
  });

  app.post('/api/admin/status', async (ctx) => {
    admin(ctx);
    const body = parseOrThrow(statusSchema, await ctx.req.json().catch(() => ({})));
    await c.moderation.setStatus(body.targetType, body.targetId, body.status);
    return ctx.json({ ok: true });
  });

  /** A one-time link for someone who forgot their password. The response holds a secret, so nothing may keep it. */
  app.post('/api/admin/reset-links', async (ctx) => {
    const by = admin(ctx);
    const limit = await c.limiter.hit(`reset-link:${by.id}`, 30, 60 * 60 * 1000);
    if (!limit.ok) throw new HTTPException(429, { message: 'That is a lot of reset links. Wait a while.' });
    const body = parseOrThrow(resetLinkSchema, await ctx.req.json().catch(() => ({})));
    const link = await c.recovery.makeLink(by.id, body.username);
    ctx.header('Cache-Control', 'no-store');
    return ctx.json(link);
  });

  app.all('/api/*', (ctx) => ctx.json({ error: 'Not found.' }, 404));

  return app;
}
