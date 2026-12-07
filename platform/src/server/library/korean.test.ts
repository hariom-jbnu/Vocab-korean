import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContainer, type Container } from '../container';
import { createApp } from '../http/app';
import { importKoreanLibrary, keepCardIds, MASTER_CODE, partCode, readPlanFolder } from './korean';

const PLAN_DIR = fileURLToPath(new URL('../../../../data/plan', import.meta.url));
let c: Container;
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'vocab-lib-'));
  c = createContainer({ dbFile: ':memory:', mediaDir: dir });
});
afterEach(() => {
  c.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('Korean library import', () => {
  it('creates the 2,000-word deck and 29 topic decks on /@korean', async () => {
    const report = await importKoreanLibrary(c, readPlanFolder(PLAN_DIR));
    expect(report.problems).toEqual([]);
    expect(report.creator.slug).toBe('korean');
    expect(report.decks).toHaveLength(30);
    expect(report.decks[0]).toEqual({ code: MASTER_CODE, title: 'Korean 2000: Hindi + English', cards: 2000, action: 'created' });
    expect(report.decks.slice(1).reduce((n, d) => n + d.cards, 0)).toBe(2000);
    expect(report.decks[1].code).toBe('KD23');

    const practice = await c.decks.getForPractice(MASTER_CODE);
    expect(practice.cards).toHaveLength(2000);
    expect(practice.deck).toMatchObject({ targetLang: 'ko', sourceLang: 'hi', altLang: 'en' });
    expect(practice.rules.wordsPerSession).toBe(15);
    expect(practice.creator.slug).toBe('korean');

    const page = await c.decks.getCreatorPage('korean');
    expect(page.decks).toHaveLength(30);
  });

  it('is safe to run again: same decks, same card ids, so progress survives', async () => {
    await importKoreanLibrary(c, readPlanFolder(PLAN_DIR));
    const before = await c.decks.getForPractice(MASTER_CODE);
    const user = await c.stores.users.create({ kind: 'guest', role: 'learner', displayName: 'Guest' });
    await c.progress.record(user, { deckId: before.deck.id, cardId: before.cards[0].id, skill: 'vocab', grade: 3, outcome: 'right' });

    const again = await importKoreanLibrary(c, readPlanFolder(PLAN_DIR));
    expect(again.decks.every((d) => d.action === 'updated')).toBe(true);
    const after = await c.decks.getForPractice(MASTER_CODE);
    expect(after.cards.map((x) => x.id)).toEqual(before.cards.map((x) => x.id));
    expect(Object.keys(await c.progress.load(user, after.deck.id, 'vocab'))).toEqual([before.cards[0].id]);
    expect((await c.decks.getCreatorPage('korean')).decks).toHaveLength(30);
  });

  it('only builds the big deck with parts: false', async () => {
    const report = await importKoreanLibrary(c, readPlanFolder(PLAN_DIR), { parts: false });
    expect(report.decks.map((d) => d.code)).toEqual([MASTER_CODE]);
  });

  it('picks another code when a teacher already owns KR2K, and finds it again next time', async () => {
    const s = await c.auth.register({ username: 'priya', password: 'secret123' });
    const priya = (await c.stores.creators.getByOwner(s.user.id))!;
    await c.stores.decks.create({ creatorId: priya.id, code: MASTER_CODE, title: 'Mine', description: '', targetLang: 'ko', sourceLang: 'en', scriptMeta: { script: 'Hang', direction: 'ltr', readingLabel: 'Romanization' }, ruleOverrides: {}, branding: {}, visibility: 'public' });
    const first = await importKoreanLibrary(c, readPlanFolder(PLAN_DIR), { parts: false });
    expect(first.decks[0].code).not.toBe(MASTER_CODE);
    const second = await importKoreanLibrary(c, readPlanFolder(PLAN_DIR), { parts: false });
    expect(second.decks[0]).toMatchObject({ code: first.decks[0].code, action: 'updated' });
  });

  it('serves the deck to a guest over HTTP by its code', async () => {
    await importKoreanLibrary(c, readPlanFolder(PLAN_DIR), { parts: false });
    const res = await createApp(c).request('/api/decks/code/kr2k');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { cards: { term: string; examples: unknown[] }[] };
    expect(body.cards).toHaveLength(2000);
    expect(body.cards.every((x) => x.examples.length === 2)).toBe(true);
  });

  it('library account cannot be signed in to', async () => {
    await importKoreanLibrary(c, readPlanFolder(PLAN_DIR), { parts: false });
    await expect(c.auth.login({ username: 'korean_library', password: '' })).rejects.toThrow('Wrong username or password.');
  });
});

describe('helpers', () => {
  it('makes fixed part codes', () => {
    expect(partCode({ source: 'image', index: 1 })).toBe('KD23');
    expect(partCode({ source: 'image', index: 20 })).toBe('KD2P');
    expect(partCode({ source: 'common', index: 9 })).toBe('KC2B');
  });

  it('keeps ids by word, in order for words spelled the same', () => {
    const existing = [
      { id: 'a', term: '눈' },
      { id: 'b', term: '눈' },
      { id: 'c', term: '물' },
    ] as never[];
    const next = [{ term: '물' }, { term: '눈' }, { term: '눈' }, { term: '불' }].map((x) => ({ ...x, meaning: 'm', examples: [] }));
    expect(keepCardIds(next, existing).map((x) => x.id)).toEqual(['c', 'a', 'b', undefined]);
  });
});
