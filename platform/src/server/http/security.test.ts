import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createContainer, type Container } from '../container';
import { createApp } from './app';

let c: Container;
let app: ReturnType<typeof createApp>;
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'vocab-security-'));
  c = createContainer({ dbFile: ':memory:', mediaDir: dir });
  app = createApp(c);
});
afterEach(() => {
  c.close();
  rmSync(dir, { recursive: true, force: true });
});

const PHONE = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const LAPTOP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0';

/** A browser: keeps its session cookie, sends its own User-Agent. */
function browser(userAgent = LAPTOP) {
  let cookie = '';
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, {
      method,
      // Browsers send Origin on every non-GET request; bodiless ones count as form posts for the CSRF check.
      headers: { 'User-Agent': userAgent, Origin: 'http://localhost', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = /max-age=0/i.test(set) ? '' : set.split(';')[0];
    return { status: res.status, json: (await res.json().catch(() => null)) as any };
  };
  return Object.assign(call, { cookie: () => cookie });
}

async function signedUp(username = 'mina', password = 'secret123') {
  const b = browser();
  expect((await b('POST', '/api/auth/register', { username, password, displayName: 'Mina Park' })).status).toBe(200);
  return b;
}

describe('password rules at sign-up', () => {
  it('refuses common, guessable and username-based passwords, and says why', async () => {
    const b = browser();
    const tries: [string, RegExp][] = [
      ['password1', /most common/],
      ['lmnopqrs', /too easy/],
      ['mina2024!', /username or name/],
      ['Vocab2024', /name of this site/],
      ['short', /at least 8/],
    ];
    for (const [password, why] of tries) {
      const res = await b('POST', '/api/auth/register', { username: 'mina', password });
      expect(res.status, password).toBe(400);
      expect(res.json.error, password).toMatch(why);
    }
    expect((await b('POST', '/api/auth/register', { username: 'mina', password: 'kimchi stew on fridays' })).status).toBe(200);
  });

  it('never checks passwords at sign-in, so older accounts still sign in', async () => {
    await c.auth.register({ username: 'old', password: 'old12345' }, undefined, { checkPassword: false });
    expect((await browser()('POST', '/api/auth/login', { username: 'old', password: 'old12345' })).status).toBe(200);
  });
});

describe('changing the password', () => {
  it('needs the current password and a good new one', async () => {
    const b = await signedUp();
    expect((await b('POST', '/api/me/password', { currentPassword: 'wrong-one', newPassword: 'kimchi stew on fridays' })).status).toBe(401);
    const same = await b('POST', '/api/me/password', { currentPassword: 'secret123', newPassword: 'secret123' });
    expect(same.status).toBe(400);
    expect(same.json.error).toMatch(/current password/);
    const weak = await b('POST', '/api/me/password', { currentPassword: 'secret123', newPassword: 'minapark1' });
    expect(weak.status).toBe(400);
    expect(weak.json.error).toMatch(/username or name/);
    expect((await browser()('POST', '/api/me/password', { currentPassword: 'x', newPassword: 'y' })).status).toBe(401);
  });

  it('signs every other browser out, gives this one a new session, and swaps the password', async () => {
    const laptop = await signedUp();
    const phone = browser(PHONE);
    await phone('POST', '/api/auth/login', { username: 'mina', password: 'secret123' });
    const before = laptop.cookie();

    const res = await laptop('POST', '/api/me/password', { currentPassword: 'secret123', newPassword: 'kimchi stew on fridays' });
    expect(res.status).toBe(200);
    expect(res.json.ended).toBe(1);
    expect(laptop.cookie()).not.toBe(before);
    expect((await laptop('GET', '/api/me')).json.user.username).toBe('mina');
    expect((await phone('GET', '/api/me')).json.user).toBeNull();

    // The old cookie is dead too: a stolen copy of it stops working.
    const stolen = await app.request('/api/me', { headers: { Cookie: before } });
    expect(((await stolen.json()) as { user: unknown }).user).toBeNull();

    expect((await browser()('POST', '/api/auth/login', { username: 'mina', password: 'secret123' })).status).toBe(401);
    expect((await browser()('POST', '/api/auth/login', { username: 'mina', password: 'kimchi stew on fridays' })).status).toBe(200);
  });

  it('explains that a Google account has no password, and limits tries', async () => {
    const g = await c.auth.signInWithGoogle({ sub: 'g-1', name: 'Gyu' });
    const res = await app.request('/api/me/password', {
      method: 'POST',
      headers: { Cookie: `vp_session=${g.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword: '', newPassword: 'kimchi stew on fridays' }),
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/Google/);

    const b = await signedUp();
    let last = 0;
    for (let i = 0; i < 11; i++) last = (await b('POST', '/api/me/password', { currentPassword: `guess-${i}`, newPassword: 'kimchi stew on fridays' })).status;
    expect(last).toBe(429);
  });
});

describe('signed-in devices', () => {
  it('lists each browser by a coarse label, this one first, and signs others out', async () => {
    const laptop = await signedUp();
    const phone = browser(PHONE);
    await phone('POST', '/api/auth/login', { username: 'mina', password: 'secret123' });
    const tablet = browser('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1');
    await tablet('POST', '/api/auth/login', { username: 'mina', password: 'secret123' });

    const list = (await laptop('GET', '/api/me/sessions')).json.sessions as { id: string; device: string; current: boolean }[];
    expect(list.map((s) => [s.device, s.current])).toEqual([
      ['Firefox on Mac', true],
      ['Safari on iPad', false],
      ['Chrome on Android', false],
    ]);
    expect(list.every((s) => /^[0-9a-f]{16}$/.test(s.id))).toBe(true);

    // One device out; this browser cannot end itself this way.
    expect((await laptop('DELETE', `/api/me/sessions/${list[2].id}`)).status).toBe(200);
    expect((await phone('GET', '/api/me')).json.user).toBeNull();
    expect((await laptop('DELETE', `/api/me/sessions/${list[0].id}`)).status).toBe(404);
    expect((await tablet('DELETE', `/api/me/sessions/${list[0].id}`)).status).toBe(200); // another device may end this one

    expect((await laptop('GET', '/api/me')).json.user).toBeNull();
    await laptop('POST', '/api/auth/login', { username: 'mina', password: 'secret123' });
    expect((await laptop('DELETE', '/api/me/sessions')).json.ended).toBe(1);
    expect((await tablet('GET', '/api/me')).json.user).toBeNull();
    expect((await laptop('GET', '/api/me/sessions')).json.sessions).toHaveLength(1);

    // Another account cannot end these sessions, and guests have no list.
    const other = await signedUp('omar');
    const mine = (await laptop('GET', '/api/me/sessions')).json.sessions[0].id as string;
    expect((await other('DELETE', `/api/me/sessions/${mine}`)).status).toBe(404);
    expect((await browser()('GET', '/api/me/sessions')).status).toBe(401);
  });

  it('keeps only the label, and lists the sessions in the data download', async () => {
    const laptop = await signedUp();
    const stored = c.db.$client.prepare('select device from sessions').all() as { device: string }[];
    expect(stored).toEqual([{ device: 'Firefox on Mac' }]);
    const data = (await laptop('GET', '/api/me/export')).json;
    expect(data.sessions).toEqual([expect.objectContaining({ device: 'Firefox on Mac' })]);
    expect(JSON.stringify(data)).not.toMatch(/Gecko|token/i);
  });
});

describe('changing the name', () => {
  it('tidies spaces, limits the length, and is for accounts only', async () => {
    const b = await signedUp();
    const res = await b('PATCH', '/api/me', { displayName: '  Mina   P.  ' });
    expect(res.status).toBe(200);
    expect(res.json.user.displayName).toBe('Mina P.');
    expect((await b('GET', '/api/me')).json.user.displayName).toBe('Mina P.');
    expect((await b('PATCH', '/api/me', { displayName: '   ' })).status).toBe(400);
    expect((await b('PATCH', '/api/me', { displayName: 'x'.repeat(61) })).status).toBe(400);
    const guest = browser();
    await guest('POST', '/api/auth/guest');
    expect((await guest('PATCH', '/api/me', { displayName: 'Me' })).status).toBe(401);
  });
});

describe('sessions when access changes', () => {
  it('ends the guest session when the guest signs up, so the old token cannot be reused', async () => {
    const b = browser();
    expect((await b('POST', '/api/auth/guest')).status).toBe(200);
    const guestCookie = b.cookie();
    expect((await b('POST', '/api/auth/register', { username: 'mina', password: 'kimchi stew on fridays' })).status).toBe(200);
    expect(b.cookie()).not.toBe(guestCookie);

    const replay = await app.request('/api/me', { headers: { Cookie: guestCookie } });
    expect(((await replay.json()) as { user: unknown }).user).toBeNull();
    expect((await b('GET', '/api/me/sessions')).json.sessions).toHaveLength(1);
  });
});
