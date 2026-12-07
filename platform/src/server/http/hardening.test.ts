import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createContainer, type Container } from '../container';
import { createApp, JSON_BODY_LIMIT, type AppOptions } from './app';

let c: Container;
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'vocab-hard-'));
  c = createContainer({ dbFile: ':memory:', mediaDir: join(dir, 'media') });
});
afterEach(() => {
  c.close();
  rmSync(dir, { recursive: true, force: true });
});

const appWith = (opts: AppOptions = {}) => createApp(c, opts);

describe('request ids and logs', () => {
  it('gives every response a request id and keeps a sane one from the caller', async () => {
    const app = appWith();
    const res = await app.request('/api/health');
    expect(res.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/);
    const echoed = await app.request('/api/health', { headers: { 'X-Request-Id': 'trace-abc-123' } });
    expect(echoed.headers.get('x-request-id')).toBe('trace-abc-123');
  });

  it('answers unexpected errors with the request id, not the stack', async () => {
    const app = appWith();
    c.decks.getCreatorPage = async () => {
      throw new Error('database exploded at /secret/path');
    };
    const res = await app.request('/api/creators/demo');
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: string; requestId: string };
    expect(body.error).toBe('Something went wrong on the server.');
    expect(body.requestId).toBe(res.headers.get('x-request-id'));
    expect(JSON.stringify(body)).not.toContain('secret');
  });
});

describe('health', () => {
  it('reports liveness with the version and readiness with a database check', async () => {
    const app = appWith();
    const health = (await (await app.request('/api/health')).json()) as { ok: boolean; version: string };
    expect(health.ok).toBe(true);
    expect(health.version).toMatch(/^\d+\.\d+\.\d+/);
    const ready = await app.request('/api/ready');
    expect(ready.status).toBe(200);
    expect(await ready.json()).toEqual({ ok: true, checks: { database: 'ok' } });
  });

  it('says 503 when the database is gone', async () => {
    const app = appWith();
    c.close();
    const ready = await app.request('/api/ready');
    expect(ready.status).toBe(503);
  });
});

describe('security headers', () => {
  it('sends a CSP and the usual hardening headers, no HSTS over plain http', async () => {
    const res = await appWith().request('/api/health');
    const csp = res.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-frame-options')).toBe('SAMEORIGIN');
    expect(res.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(res.headers.get('strict-transport-security')).toBeNull();
    expect(res.headers.get('x-powered-by')).toBeNull();
  });

  it('adds HSTS when cookies are secure (https)', async () => {
    const res = await appWith({ secureCookies: true }).request('/api/health');
    expect(res.headers.get('strict-transport-security')).toContain('max-age=');
  });
});

describe('CSRF', () => {
  const form = (origin?: string) => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Host: 'localhost:5173', ...(origin ? { Origin: origin } : {}) },
    body: 'state=x&email=a%40b.co',
  });

  it('blocks form posts from another site', async () => {
    const res = await appWith().request('http://localhost:5173/api/auth/google/mock', form('https://evil.example'));
    expect(res.status).toBe(403);
  });

  it('lets our own pages post forms', async () => {
    const res = await appWith().request('http://localhost:5173/api/auth/google/mock', form('http://localhost:5173'));
    expect(res.status).not.toBe(403);
  });

  it('accepts the public address behind a proxy', async () => {
    const res = await appWith({ publicUrl: 'https://vocab.example.com' }).request('http://localhost:5173/api/auth/google/mock', form('https://vocab.example.com'));
    expect(res.status).not.toBe(403);
  });
});

describe('body limits', () => {
  it('refuses JSON bodies over the limit with 413', async () => {
    const big = JSON.stringify({ username: 'x'.repeat(JSON_BODY_LIMIT), password: 'y' });
    const res = await appWith().request('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: big });
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: 'That is too much data for one request.' });
  });
});

describe('client address for rate limits', () => {
  async function loginTries(app: ReturnType<typeof createApp>, n: number) {
    const statuses: number[] = [];
    for (let i = 0; i < n; i++) {
      const res = await app.request('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `10.0.0.${i}` },
        body: JSON.stringify({ username: 'nobody', password: 'wrong-password' }),
      });
      statuses.push(res.status);
    }
    return statuses;
  }

  it('ignores a faked X-Forwarded-For by default', async () => {
    const statuses = await loginTries(appWith(), 31);
    expect(statuses.at(-1)).toBe(429);
  });

  it('uses X-Forwarded-For only behind a trusted proxy', async () => {
    const statuses = await loginTries(appWith({ trustProxy: true }), 31);
    expect(statuses).not.toContain(429);
  });
});

describe('compression and caching', () => {
  it('gzips big JSON and answers 304 to a matching ETag', async () => {
    const app = appWith();
    const s = await c.auth.register({ username: 'kim', password: 'secret123' });
    const creator = (await c.stores.creators.getByOwner(s.user.id))!;
    const d = await c.stores.decks.create({
      creatorId: creator.id,
      code: 'ABCD',
      title: 'Big',
      description: '',
      targetLang: 'ko',
      sourceLang: 'en',
      scriptMeta: { script: 'Hang', direction: 'ltr', readingLabel: 'Romanization' },
      ruleOverrides: {},
      branding: {},
      visibility: 'public',
    });
    await c.stores.decks.replaceCards(
      d.id,
      Array.from({ length: 200 }, (_, i) => ({ term: `단어${i}`, meaning: `word ${i}`, examples: [{ text: '예문입니다.', translation: 'An example.' }] })),
    );

    const res = await app.request('/api/decks/code/ABCD', { headers: { 'Accept-Encoding': 'gzip' } });
    expect(res.headers.get('content-encoding')).toBe('gzip');
    const tag = res.headers.get('etag');
    expect(tag).toBeTruthy();
    const again = await app.request('/api/decks/code/ABCD', { headers: { 'If-None-Match': tag! } });
    expect(again.status).toBe(304);
  });
});
