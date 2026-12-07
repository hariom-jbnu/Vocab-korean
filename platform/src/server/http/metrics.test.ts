import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createContainer, type Container } from '../container';
import { tokenMatches } from '../metrics';
import { createApp } from './app';

const TOKEN = 'test-metrics-token-0123456789';

let c: Container;
let app: ReturnType<typeof createApp>;
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'vocab-metrics-'));
  c = createContainer({ dbFile: ':memory:', mediaDir: join(dir, 'media'), backupDir: join(dir, 'backups') });
  app = createApp(c, { metricsToken: TOKEN });
});
afterEach(() => {
  c.close();
  rmSync(dir, { recursive: true, force: true });
});

function browser() {
  let cookie = '';
  return async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: { Origin: 'http://localhost', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, json: (await res.json().catch(() => null)) as any };
  };
}

async function scrape(token = TOKEN) {
  const res = await app.request('/metrics', { headers: { Authorization: `Bearer ${token}` } });
  return { status: res.status, type: res.headers.get('content-type'), cache: res.headers.get('cache-control'), text: await res.text() };
}

/** The value of one series, e.g. value(text, 'vocab_answers_total{skill="vocab"}'). */
function value(text: string, series: string): number | undefined {
  const line = text.split('\n').find((l) => l.startsWith(`${series} `));
  return line ? Number(line.slice(series.length + 1)) : undefined;
}

async function makeDeck(b: ReturnType<typeof browser>) {
  const res = await b('POST', '/api/studio/decks', { title: 'Metrics deck', targetLang: 'ko', sourceLang: 'en', cardText: '물 | water\n밥 | rice' });
  expect(res.status).toBe(201);
  return res.json.deck as { id: string; code: string };
}

describe('GET /metrics', () => {
  it('is off without a token, and needs the right Bearer token when on', async () => {
    const off = createApp(c);
    expect((await off.request('/metrics')).status).toBe(404);

    const none = await app.request('/metrics');
    expect(none.status).toBe(401);
    expect(none.headers.get('www-authenticate')).toMatch(/^Bearer/);
    expect((await scrape('wrong-token-wrong-token')).status).toBe(401);

    const ok = await scrape();
    expect(ok.status).toBe(200);
    expect(ok.type).toMatch(/^text\/plain; version=0\.0\.4/);
    expect(ok.cache).toBe('no-store');
    expect(value(ok.text, `vocab_build_info{version="${(await (await app.request('/api/health')).json()).version}",node="${process.version}"}`)).toBe(1);
  });

  it('counts requests by route pattern, never by raw path', async () => {
    const b = browser();
    await b('POST', '/api/auth/register', { username: 'mina', password: 'kimchi stew on fridays' });
    const deck = await makeDeck(b);
    await b('GET', `/api/decks/code/${deck.code}`);
    await b('GET', `/api/decks/code/${deck.code}`);
    await b('GET', '/api/decks/code/ZZZZ');
    await b('GET', '/api/nothing-here');

    const { text } = await scrape();
    expect(value(text, 'http_requests_total{method="GET",route="/api/decks/code/:code",status="200"}')).toBe(2);
    expect(value(text, 'http_requests_total{method="GET",route="/api/decks/code/:code",status="404"}')).toBe(1);
    expect(value(text, 'http_requests_total{method="GET",route="/api/*",status="404"}')).toBe(1);
    expect(value(text, 'http_request_duration_seconds_count{method="GET",route="/api/decks/code/:code",status="200"}')).toBe(2);
    expect(text).not.toContain(deck.code);
    expect(text).not.toContain('ZZZZ');
  });

  it('counts answers by skill (a repeated queued answer once) and account events', async () => {
    const b = browser();
    await b('POST', '/api/auth/register', { username: 'mina', password: 'kimchi stew on fridays' });
    const deck = await makeDeck(b);
    const { json } = await b('GET', `/api/decks/code/${deck.code}`);
    const answer = { deckId: deck.id, cardId: json.cards[0].id, skill: 'reading', grade: 3, outcome: 'right', clientId: 'answer-1' };
    expect((await b('POST', '/api/progress', answer)).status).toBe(200);
    expect((await b('POST', '/api/progress', answer)).json.duplicate).toBe(true);
    await browser()('POST', '/api/auth/login', { username: 'mina', password: 'wrong password here' });
    await browser()('POST', '/api/auth/login', { username: 'mina', password: 'kimchi stew on fridays' });

    const { text } = await scrape();
    expect(value(text, 'vocab_answers_total{skill="reading"}')).toBe(1);
    expect(value(text, 'vocab_answers_total{skill="writing"}')).toBe(0);
    expect(value(text, 'vocab_auth_events_total{event="sign_up"}')).toBe(1);
    expect(value(text, 'vocab_auth_events_total{event="sign_in"}')).toBe(1);
    expect(value(text, 'vocab_auth_events_total{event="sign_in_failed"}')).toBe(1);
    expect(value(text, 'vocab_auth_events_total{event="password_reset"}')).toBe(0);
  });

  it('reports accounts, sessions, decks, words and storage', async () => {
    const b = browser();
    await b('POST', '/api/auth/guest');
    await b('POST', '/api/auth/register', { username: 'mina', password: 'kimchi stew on fridays' });
    await makeDeck(b);
    await browser()('POST', '/api/auth/guest');

    const { text } = await scrape();
    // The first guest became mina; the second is still a guest.
    expect(value(text, 'vocab_accounts{kind="member"}')).toBe(1);
    expect(value(text, 'vocab_accounts{kind="guest"}')).toBe(1);
    expect(value(text, 'vocab_sessions')).toBe(2);
    expect(value(text, 'vocab_decks')).toBe(1);
    expect(value(text, 'vocab_cards')).toBe(2);
    expect(value(text, 'vocab_open_reports')).toBe(0);
    expect(value(text, 'vocab_database_bytes')).toBeGreaterThan(0);
    expect(value(text, 'vocab_media_bytes')).toBe(0);
    expect(value(text, 'vocab_backup_last_success_timestamp_seconds')).toBe(0);
    expect(value(text, 'vocab_housekeeping_last_success_timestamp_seconds')).toBe(0);
  });

  it('shows when the last backup and housekeeping ran, for alerts', async () => {
    const before = Math.floor(Date.now() / 1000);
    await c.backups.create();
    await c.housekeeping.run();
    const { text } = await scrape();
    expect(value(text, 'vocab_backup_last_success_timestamp_seconds')).toBeGreaterThanOrEqual(before);
    expect(value(text, 'vocab_housekeeping_last_success_timestamp_seconds')).toBeGreaterThanOrEqual(before);
  });

  it('writes valid Prometheus text: every sample line is name{labels} number', async () => {
    await browser()('GET', '/api/health');
    const { text } = await scrape();
    const samples = text.split('\n').filter((l) => l && !l.startsWith('#'));
    expect(samples.length).toBeGreaterThan(20);
    for (const line of samples) expect(line).toMatch(/^[a-zA-Z_:][a-zA-Z0-9_:]*(\{[^}]*\})? -?(\d+(\.\d+)?(e[+-]?\d+)?|NaN|\+Inf|-Inf)$/);
  });
});

describe('tokenMatches', () => {
  it('needs the exact token', () => {
    expect(tokenMatches(TOKEN, TOKEN)).toBe(true);
    expect(tokenMatches(`${TOKEN}x`, TOKEN)).toBe(false);
    expect(tokenMatches('', TOKEN)).toBe(false);
    expect(tokenMatches(undefined, TOKEN)).toBe(false);
  });
});
