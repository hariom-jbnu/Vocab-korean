import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createContainer, type Container } from '../container';
import { pngWithMetadata } from '../media/testing';
import { EXPORTS_PER_HOUR } from '../services/account';
import { createApp } from './app';

let c: Container;
let app: ReturnType<typeof createApp>;
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'vocab-account-'));
  c = createContainer({ dbFile: ':memory:', mediaDir: dir });
  app = createApp(c);
});
afterEach(() => {
  c.close();
  rmSync(dir, { recursive: true, force: true });
});

/** A tiny browser: keeps the session cookie between calls (and drops it when the server clears it). */
function client() {
  let cookie = '';
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = /max-age=0/i.test(set) ? '' : set.split(';')[0];
    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* not JSON */
    }
    return { status: res.status, headers: res.headers, text, json };
  };
  const upload = async (bytes: Uint8Array) => {
    const fd = new FormData();
    fd.append('file', new Blob([Uint8Array.from(bytes)]), 'x.png');
    const res = await app.request('/api/media', { method: 'POST', headers: { Cookie: cookie, Origin: 'http://localhost' }, body: fd });
    return ((await res.json()) as { id: string }).id;
  };
  return Object.assign(call, { upload, cookie: () => cookie });
}

/** A teacher with one deck of two words, a picture on the first, and a student who practiced it. */
async function world() {
  const teacher = client();
  expect((await teacher('POST', '/api/auth/register', { username: 'priya', password: 'secret123' })).status).toBe(200);
  const created = await teacher('POST', '/api/studio/decks', { title: 'Food', targetLang: 'ko', sourceLang: 'en', cardText: '물 | water | mul\n밥 | rice | bap' });
  const { id: deckId, code } = created.json.deck;
  const cards = (await teacher('GET', `/api/decks/code/${code}`)).json.cards as { id: string }[];
  const picture = await teacher.upload(pngWithMetadata());
  expect((await teacher('PUT', `/api/studio/decks/${deckId}/cards/${cards[0].id}/image`, { mediaId: picture })).status).toBe(200);
  const unused = await teacher.upload(pngWithMetadata(4, [10, 200, 10]));

  const student = client();
  await student('POST', '/api/progress', { deckId, cardId: cards[0].id, skill: 'vocab', grade: 3, outcome: 'right' });
  return { teacher, student, deckId, code, cards, picture, unused };
}

describe('download my data', () => {
  it('gives one JSON file with everything about the account, and no secrets', async () => {
    const { teacher, deckId, code, cards, picture } = await world();
    // The teacher also practices, pauses a word and reports one.
    await teacher('POST', '/api/progress', { deckId, cardId: cards[1].id, skill: 'reading', grade: 1, outcome: 'wrong', ms: 2500 });
    await teacher('POST', '/api/me/paused', { deckId, cardId: cards[1].id });
    await teacher('POST', '/api/reports', { targetType: 'card', targetId: cards[0].id, reason: 'wrong', note: 'typo' });
    await teacher('PATCH', '/api/me/settings', { dailyGoal: 35 });

    const res = await teacher('GET', '/api/me/export');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toMatch(/^attachment; filename="vocab-my-data-\d{4}-\d{2}-\d{2}\.json"$/);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const data = res.json;
    expect(data).toMatchObject({ format: 'vocab-platform-account', version: 1, settings: { dailyGoal: 35 } });
    expect(data.account).toMatchObject({ kind: 'member', username: 'priya', signsInWith: ['password'] });
    expect(data.creator.slug).toBe('priya');
    expect(data.decks).toHaveLength(1);
    expect(data.decks[0]).toMatchObject({ id: deckId, code });
    expect(data.decks[0].cards.map((card: { term: string }) => card.term)).toEqual(['물', '밥']);
    expect(data.progress).toEqual([expect.objectContaining({ deckId, cardId: cards[1].id, skill: 'reading' })]);
    expect(data.answers).toEqual([expect.objectContaining({ cardId: cards[1].id, outcome: 'wrong', grade: 1, ms: 2500 })]);
    expect(data.paused).toEqual([expect.objectContaining({ cardId: cards[1].id, reason: 'manual' })]);
    expect(data.reports).toEqual([expect.objectContaining({ targetId: cards[0].id, reason: 'wrong', note: 'typo' })]);
    expect(data.media.map((m: { id: string; url: string }) => m.url)).toContain(`/media/${picture}`);

    // Nothing that could sign someone in, and no paths on the server.
    expect(res.text).not.toMatch(/scrypt|passwordHash|password_hash|tokenHash|token_hash|"path"/);
  });

  it('works for a guest, refuses a browser with no session, and is rate limited', async () => {
    const { student } = await world();
    const mine = await student('GET', '/api/me/export');
    expect(mine.status).toBe(200);
    expect(mine.json.account).toMatchObject({ kind: 'guest', signsInWith: [] });
    expect(mine.json.answers).toHaveLength(1);
    expect(mine.json.decks).toEqual([]);

    expect((await client()('GET', '/api/me/export')).status).toBe(401);

    for (let i = 1; i < EXPORTS_PER_HOUR; i++) expect((await student('GET', '/api/me/export')).status).toBe(200);
    const limited = await student('GET', '/api/me/export');
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
  });
});

describe('delete my account', () => {
  it('asks for the account name and the password', async () => {
    const { teacher } = await world();
    expect((await teacher('DELETE', '/api/me', { confirm: 'someone', password: 'secret123' })).status).toBe(400);
    expect((await teacher('DELETE', '/api/me', { confirm: 'priya' })).status).toBe(401);
    expect((await teacher('DELETE', '/api/me', { confirm: 'priya', password: 'wrong-one' })).status).toBe(401);
    expect((await teacher('GET', '/api/me')).json.user.username).toBe('priya');
    expect((await client()('DELETE', '/api/me', { confirm: 'delete' })).status).toBe(401);
  });

  it('removes the account, its decks, words, progress and unused files, and signs the browser out', async () => {
    const { teacher, student, code, deckId, cards, picture, unused } = await world();
    await teacher('POST', '/api/progress', { deckId, cardId: cards[0].id, skill: 'vocab', grade: 3, outcome: 'right' });
    // A report the teacher filed on someone else's deck stays, without the teacher's id.
    const other = client();
    await other('POST', '/api/auth/register', { username: 'omar', password: 'secret123' });
    const otherDeck = (await other('POST', '/api/studio/decks', { title: 'Other', targetLang: 'ko', sourceLang: 'en', cardText: '책 | book' })).json.deck;
    await teacher('POST', '/api/reports', { targetType: 'deck', targetId: otherDeck.id, reason: 'spam' });
    const teacherId = (await teacher('GET', '/api/me')).json.user.id as string;
    const studentBefore = (await student('GET', '/api/me/export')).json;

    expect(existsSync(join(dir, picture))).toBe(true);
    const res = await teacher('DELETE', '/api/me', { confirm: ' Priya ', password: 'secret123' });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, files: 2 });
    expect(teacher.cookie()).toBe('');

    // Signed out; the deck, its page and its files are gone; the name is free again.
    expect((await teacher('GET', '/api/me')).json.user).toBeNull();
    expect((await client()('GET', `/api/decks/code/${code}`)).status).toBe(404);
    expect((await client()('GET', '/api/creators/priya')).status).toBe(404);
    expect(existsSync(join(dir, picture))).toBe(false);
    expect(existsSync(join(dir, unused))).toBe(false);
    expect((await client()('POST', '/api/auth/register', { username: 'priya', password: 'another123' })).status).toBe(200);

    // The student's memory of those words went with them; what they answered is still theirs.
    const studentAfter = (await student('GET', '/api/me/export')).json;
    expect(studentBefore.progress).toHaveLength(1);
    expect(studentAfter.progress).toEqual([]);
    expect(studentAfter.answers).toEqual(studentBefore.answers);

    // No row anywhere still names the deleted account.
    const tables = c.db.$client.prepare(`select name from sqlite_master where type = 'table'`).all() as { name: string }[];
    for (const { name } of tables) {
      const rows = c.db.$client.prepare(`select * from "${name}"`).all() as Record<string, unknown>[];
      expect(
        rows.some((r) => Object.values(r).includes(teacherId)),
        name,
      ).toBe(false);
    }
    const reports = c.db.$client.prepare(`select reporter_id from reports`).all() as { reporter_id: string }[];
    expect(reports).toHaveLength(1);
    expect(reports[0].reporter_id).toMatch(/^deleted-/);
  });

  it('lets a guest delete with the word "delete"', async () => {
    const { student, deckId, cards } = await world();
    expect((await student('DELETE', '/api/me', { confirm: 'yes' })).status).toBe(400);
    expect((await student('DELETE', '/api/me', { confirm: 'DELETE' })).status).toBe(200);
    expect((await student('GET', '/api/me')).json.user).toBeNull();
    const after = await student('GET', `/api/progress/${deckId}?skill=vocab`);
    expect(after.json.progress).toEqual({});
    expect(cards).toHaveLength(2);
  });

  it('keeps the last admin, so reports can still be handled', async () => {
    const { teacher } = await world();
    const { users } = c.stores;
    const priya = (await users.getByUsername('priya'))!;
    await users.update(priya.id, { role: 'admin' });
    const refused = await teacher('DELETE', '/api/me', { confirm: 'priya', password: 'secret123' });
    expect(refused.status).toBe(403);
    expect(refused.json.error).toMatch(/only admin/);

    const omar = client();
    await omar('POST', '/api/auth/register', { username: 'omar', password: 'secret123' });
    await users.update((await users.getByUsername('omar'))!.id, { role: 'admin' });
    expect((await teacher('DELETE', '/api/me', { confirm: 'priya', password: 'secret123' })).status).toBe(200);
  });

  it('limits password tries', async () => {
    const { teacher } = await world();
    let last = 0;
    for (let i = 0; i < 11; i++) last = (await teacher('DELETE', '/api/me', { confirm: 'priya', password: `guess-${i}` })).status;
    expect(last).toBe(429);
  });
});

describe('answers from a shared device', () => {
  it('are refused, and nothing is stored, when they name another account', async () => {
    const { student, teacher, deckId, cards } = await world();
    const teacherId = (await teacher('GET', '/api/me')).json.user.id as string;
    const before = (await student('GET', '/api/me/export')).json.answers.length;

    const wrong = await student('POST', '/api/progress', { deckId, cardId: cards[1].id, skill: 'vocab', grade: 3, outcome: 'right', forUser: teacherId });
    expect(wrong.status).toBe(409);
    expect(wrong.json.code).toBe('other-account');
    expect((await student('GET', '/api/me/export')).json.answers).toHaveLength(before);

    // A browser with no session does not get a new guest for someone else's answer.
    const nobody = client();
    expect((await nobody('POST', '/api/progress', { deckId, cardId: cards[1].id, skill: 'vocab', grade: 3, outcome: 'right', forUser: teacherId })).status).toBe(409);
    expect(nobody.cookie()).toBe('');

    // Naming the right account works as before.
    const studentId = (await student('GET', '/api/me')).json.user.id as string;
    expect((await student('POST', '/api/progress', { deckId, cardId: cards[1].id, skill: 'vocab', grade: 3, outcome: 'right', forUser: studentId })).status).toBe(200);
  });
});
