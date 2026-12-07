import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { createContainer, type Container } from '../container';
import { passwordResets } from '../adapters/sqlite/schema';
import { adminCommand } from '../services/admins';
import { LINK_UNUSABLE, RESET_LINK_HOURS } from '../services/recovery';
import { createApp } from './app';

let c: Container;
let app: ReturnType<typeof createApp>;
let dir: string;

function start(publicUrl?: string) {
  c = createContainer({ dbFile: ':memory:', mediaDir: dir, publicUrl });
  app = createApp(c, { publicUrl });
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'vocab-recovery-'));
  start();
});
afterEach(() => {
  c.close();
  rmSync(dir, { recursive: true, force: true });
});

/** A browser: keeps its session cookie. */
function browser() {
  let cookie = '';
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(`http://localhost${path}`, {
      method,
      headers: { Origin: 'http://localhost', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = /max-age=0/i.test(set) ? '' : set.split(';')[0];
    return { status: res.status, headers: res.headers, json: (await res.json().catch(() => null)) as any };
  };
  return Object.assign(call, { cookie: () => cookie });
}

async function signedUp(username: string, password: string, role: 'learner' | 'admin' = 'learner') {
  const b = browser();
  const res = await b('POST', '/api/auth/register', { username, password, displayName: username === 'mina' ? 'Mina Park' : 'Site Admin' });
  expect(res.status).toBe(200);
  if (role === 'admin') await c.stores.users.update(res.json.user.id, { role: 'admin' });
  return b;
}

const tokenOf = (path: string) => path.split('#')[1];

async function linkFor(username: string) {
  const admin = await signedUp('boss', 'tea and biscuits', 'admin');
  const res = await admin('POST', '/api/admin/reset-links', { username });
  expect(res.status).toBe(200);
  return { admin, link: res.json, token: tokenOf(res.json.path) };
}

describe('password reset links', () => {
  it('lets someone who forgot their password set a new one, once, and signs every device out', async () => {
    const phone = await signedUp('mina', 'kimchi stew on fridays');
    const laptop = browser();
    expect((await laptop('POST', '/api/auth/login', { username: 'mina', password: 'kimchi stew on fridays' })).status).toBe(200);

    const { link, token } = await linkFor('mina');
    expect(link.path).toMatch(/^\/reset-password#[A-Za-z0-9_-]{43}$/);
    expect(link.username).toBe('mina');
    expect(Date.parse(link.expiresAt) - Date.now()).toBeGreaterThan((RESET_LINK_HOURS - 1) * 3_600_000);

    const stranger = browser();
    const check = await stranger('POST', '/api/auth/reset/check', { token });
    expect(check.status).toBe(200);
    expect(check.json).toMatchObject({ username: 'mina', displayName: 'Mina Park' });

    const reset = await stranger('POST', '/api/auth/reset', { token, password: 'bibimbap at noon' });
    expect(reset.status).toBe(200);
    expect(reset.json).toEqual({ username: 'mina', sessionsEnded: 2 });
    // Nobody is signed in by a reset link.
    expect(stranger.cookie()).toBe('');

    expect((await phone('GET', '/api/me')).json.user).toBeNull();
    expect((await laptop('GET', '/api/me')).json.user).toBeNull();
    expect((await browser()('POST', '/api/auth/login', { username: 'mina', password: 'kimchi stew on fridays' })).status).toBe(401);
    expect((await browser()('POST', '/api/auth/login', { username: 'mina', password: 'bibimbap at noon' })).status).toBe(200);

    // Spent.
    const again = await stranger('POST', '/api/auth/reset', { token, password: 'someone else again' });
    expect(again.status).toBe(410);
    expect(again.json.error).toBe(LINK_UNUSABLE);
  });

  it('answers every unusable link the same way', async () => {
    await signedUp('mina', 'kimchi stew on fridays');
    const { token } = await linkFor('mina');
    const b = browser();
    for (const bad of ['', 'x', 'A'.repeat(43), `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`, '../../etc/passwd']) {
      const res = await b('POST', '/api/auth/reset/check', { token: bad });
      expect(res.status, bad).toBe(410);
      expect(res.json.error).toBe(LINK_UNUSABLE);
    }
    c.db
      .update(passwordResets)
      .set({ expiresAt: Date.now() - 1000 })
      .run();
    expect((await b('POST', '/api/auth/reset/check', { token })).status).toBe(410);
    expect((await b('POST', '/api/auth/reset', { token, password: 'bibimbap at noon' })).status).toBe(410);
  });

  it('stores only a hash of the secret, and a new link retires the old one', async () => {
    await signedUp('mina', 'kimchi stew on fridays');
    const { admin, token: first } = await linkFor('mina');
    const rows = c.db.select().from(passwordResets).all();
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(first);

    const second = tokenOf((await admin('POST', '/api/admin/reset-links', { username: 'mina' })).json.path);
    const b = browser();
    expect((await b('POST', '/api/auth/reset/check', { token: first })).status).toBe(410);
    expect((await b('POST', '/api/auth/reset/check', { token: second })).status).toBe(200);
  });

  it('refuses a weak new password and leaves the link usable', async () => {
    await signedUp('mina', 'kimchi stew on fridays');
    const { token } = await linkFor('mina');
    const b = browser();
    const weak = await b('POST', '/api/auth/reset', { token, password: 'minapark1' });
    expect(weak.status).toBe(400);
    expect(weak.json.error).toMatch(/username or name/);
    expect((await b('POST', '/api/auth/reset', { token, password: 'bibimbap at noon' })).status).toBe(200);
  });

  it('lets only one of two requests at the same moment use a link', async () => {
    await signedUp('mina', 'kimchi stew on fridays');
    const { token } = await linkFor('mina');
    const [a, b] = await Promise.all([
      browser()('POST', '/api/auth/reset', { token, password: 'first one wins here' }),
      browser()('POST', '/api/auth/reset', { token, password: 'second one loses now' }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 410]);
  });

  it('is for admins only, says which account is unknown, and keeps the answer out of caches', async () => {
    const learner = await signedUp('mina', 'kimchi stew on fridays');
    expect((await learner('POST', '/api/admin/reset-links', { username: 'mina' })).status).toBe(403);
    expect((await browser()('POST', '/api/admin/reset-links', { username: 'mina' })).status).toBe(401);

    const admin = await signedUp('boss', 'tea and biscuits', 'admin');
    const missing = await admin('POST', '/api/admin/reset-links', { username: 'nobody' });
    expect(missing.status).toBe(404);
    const made = await admin('POST', '/api/admin/reset-links', { username: ' MINA ' });
    expect(made.status).toBe(200);
    expect(made.headers.get('cache-control')).toBe('no-store');
    expect(made.json.url).toBeUndefined();
  });

  it('builds the full address from PUBLIC_URL, never from the Host header', async () => {
    c.close();
    start('https://words.example.org');
    await signedUp('mina', 'kimchi stew on fridays');
    const { link } = await linkFor('mina');
    // The requests went to http://localhost; the link still points at the public address.
    expect(link.url).toMatch(/^https:\/\/words\.example\.org\/reset-password#[A-Za-z0-9_-]{43}$/);
  });

  it('works from the command line, so the only admin can get back in', async () => {
    await signedUp('boss', 'tea and biscuits', 'admin');
    const result = await adminCommand(c.stores.users, ['reset-link', 'boss'], c.recovery);
    expect(result.ok).toBe(true);
    const line = result.lines.find((l) => l.includes('/reset-password#'))!;
    const token = tokenOf(line.trim());
    expect((await browser()('POST', '/api/auth/reset', { token, password: 'scones with jam' })).status).toBe(200);
    expect(c.db.select().from(passwordResets).where(eq(passwordResets.createdBy, 'command-line')).all()).toHaveLength(1);

    expect((await adminCommand(c.stores.users, ['reset-link', 'ghost'], c.recovery)).ok).toBe(false);
    expect((await adminCommand(c.stores.users, ['reset-link'], c.recovery)).lines[0]).toMatch(/Which account/);
  });

  it('shows past links in the data download, without their secrets, and tidies them up after 30 days', async () => {
    const mina = await signedUp('mina', 'kimchi stew on fridays');
    const { token } = await linkFor('mina');
    const exported = await mina('GET', '/api/me/export');
    expect(exported.json.passwordResets).toHaveLength(1);
    expect(Object.keys(exported.json.passwordResets[0]).sort()).toEqual(['createdAt', 'expiresAt']);
    expect(JSON.stringify(exported.json)).not.toContain(token);

    expect((await c.housekeeping.run()).resetLinks).toBe(0);
    c.db
      .update(passwordResets)
      .set({ expiresAt: Date.now() - 31 * 86_400_000 })
      .run();
    expect((await c.housekeeping.run()).resetLinks).toBe(1);
  });
});
