import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createContainer, type Container } from '../container';
import { createApp } from '../http/app';
import { createProgressService } from './progress';
import { createDashboardService } from './dashboard';
import type { User } from '../../core/types';

const IST = -330;
let c: Container;
let dir: string;
let now: Date;
let record: ReturnType<typeof createProgressService>['record'];
let dashboard: ReturnType<typeof createDashboardService>;

async function makeDeck(code: string, title: string, terms: string[]) {
  const s = await c.auth.register({ username: `t_${code.toLowerCase()}`, password: 'secret123' });
  const creator = (await c.stores.creators.getByOwner(s.user.id))!;
  const deck = await c.stores.decks.create({
    creatorId: creator.id,
    code,
    title,
    description: '',
    targetLang: 'ko',
    sourceLang: 'en',
    scriptMeta: { script: 'Hang', direction: 'ltr', readingLabel: 'Romanization' },
    ruleOverrides: {},
    branding: {},
    visibility: 'public',
  });
  const cards = await c.stores.decks.replaceCards(
    deck.id,
    terms.map((term) => ({ term, meaning: `m-${term}`, examples: [] })),
  );
  return { deck, cards };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'vocab-dash-'));
  c = createContainer({ dbFile: ':memory:', mediaDir: dir });
  now = new Date('2026-12-06T06:00:00Z'); // 11:30 in India
  const clock = () => now;
  record = createProgressService({ decks: c.stores.decks, progress: c.stores.progress, clock }).record;
  dashboard = createDashboardService({ decks: c.stores.decks, progress: c.stores.progress, settings: c.stores.settings, clock });
});
afterEach(() => {
  c.close();
  rmSync(dir, { recursive: true, force: true });
});

const at = (iso: string) => {
  now = new Date(iso);
};

describe('dashboard', () => {
  let learner: User;
  beforeEach(async () => {
    learner = (await c.stores.users.create({ kind: 'guest', role: 'learner', displayName: 'Guest' })) as User;
  });

  it('is empty before any study', async () => {
    const d = await dashboard.get(learner, IST);
    expect(d.today).toBe('2026-12-06');
    expect(d.totals).toEqual({ words: 0, dueNow: 0, dueToday: 0, answersToday: 0 });
    expect(d.forecast).toHaveLength(14);
    expect(d.goal).toEqual({ dailyGoal: 20, doneToday: 0 });
  });

  it('adds up due reviews per deck, streak, activity, forecast and stages', async () => {
    const food = await makeDeck('FDFD', 'Food', ['밥', '물', '빵']);
    const home = await makeDeck('HMHM', 'Home', ['집', '방']);

    // Three days ago: learn everything in Food (vocab) and Home (writing).
    at('2026-12-03T06:00:00Z');
    for (const card of food.cards) await record(learner, { deckId: food.deck.id, cardId: card.id, skill: 'vocab', grade: 3, outcome: 'right' });
    for (const card of home.cards) await record(learner, { deckId: home.deck.id, cardId: card.id, skill: 'writing', grade: 3, outcome: 'right' });
    // Yesterday and today: a few answers keep the streak going.
    at('2026-12-04T06:00:00Z');
    for (let i = 0; i < 5; i++) await record(learner, { deckId: food.deck.id, cardId: food.cards[0].id, skill: 'listening', grade: 1, outcome: 'wrong' });
    at('2026-12-05T06:00:00Z');
    for (let i = 0; i < 5; i++) await record(learner, { deckId: food.deck.id, cardId: food.cards[1].id, skill: 'reading', grade: 3, outcome: 'right' });
    at('2026-12-06T06:00:00Z');
    for (let i = 0; i < 6; i++) await record(learner, { deckId: home.deck.id, cardId: home.cards[0].id, skill: 'reading', grade: 3, outcome: 'right' });

    // A week later everything first learned on the 3rd is due.
    at('2026-12-13T06:00:00Z');
    const later = await dashboard.get(learner, IST);
    expect(later.totals.words).toBe(5);
    expect(later.decks.map((d) => d.code).sort()).toEqual(['FDFD', 'HMHM']);
    const foodRow = later.decks.find((d) => d.code === 'FDFD')!;
    expect(foodRow.bySkill.vocab).toEqual({ studied: 3, dueNow: 3 });
    expect(foodRow.studied).toBe(3);
    expect(later.totals.dueNow).toBeGreaterThanOrEqual(5);
    expect(later.forecast[0].count).toBe(later.totals.dueToday);
    // Streak broke: nothing since the 6th.
    expect(later.streak).toMatchObject({ current: 0, best: 4 });

    // On the 6th itself: a 4-day streak (3rd, 4th, 5th, 6th), 6 answers today.
    at('2026-12-06T07:00:00Z');
    const d = await dashboard.get(learner, IST);
    expect(d.streak).toMatchObject({ current: 4, todayCounts: true });
    expect(d.goal.doneToday).toBe(6);
    expect(d.totals.answersToday).toBe(6);
    expect(d.activity.map((a) => [a.day, a.answers])).toEqual([
      ['2026-12-03', 5],
      ['2026-12-04', 5],
      ['2026-12-05', 5],
      ['2026-12-06', 6],
    ]);
    expect(Object.values(d.stages).reduce((a, b) => a + b, 0)).toBe(5);
    expect(d.forecast.reduce((n, f) => n + f.count, 0)).toBeGreaterThan(0);

    // The word missed five times out of six answers is a trouble word.
    expect(d.trouble.map((t) => t.term)).toEqual(['밥']);
    expect(d.trouble[0]).toMatchObject({ deckCode: 'FDFD', misses: 5, answers: 6, leech: false });
  });

  it('leaves out hidden decks', async () => {
    const food = await makeDeck('FDFD', 'Food', ['밥']);
    await record(learner, { deckId: food.deck.id, cardId: food.cards[0].id, skill: 'vocab', grade: 3, outcome: 'right' });
    await c.stores.decks.update(food.deck.id, { moderationStatus: 'hidden' });
    expect((await dashboard.get(learner, IST)).decks).toEqual([]);
  });

  it('saves a daily goal and uses it for the streak threshold', async () => {
    expect(await dashboard.updateSettings(learner, { dailyGoal: 50 })).toEqual({ dailyGoal: 50 });
    expect((await dashboard.get(learner, IST)).goal.dailyGoal).toBe(50);
    await expect(dashboard.updateSettings(learner, { dailyGoal: 2 })).rejects.toThrow();
    await expect(dashboard.updateSettings(learner, { theme: 'dark' })).rejects.toThrow();
  });

  it('keeps settings when a guest signs up, and the account’s own when signing in', async () => {
    const session = await c.auth.startGuest();
    await c.stores.settings.update(session.user.id, { dailyGoal: 40 });
    const member = await c.auth.register({ username: 'mina', password: 'secret123' }, session.user.id);
    expect(await c.stores.settings.get(member.user.id)).toEqual({ dailyGoal: 40 });

    const guest2 = await c.auth.startGuest();
    await c.stores.settings.update(guest2.user.id, { dailyGoal: 100 });
    await c.auth.login({ username: 'mina', password: 'secret123' }, guest2.user.id);
    expect(await c.stores.settings.get(member.user.id)).toEqual({ dailyGoal: 40 });
  });
});

describe('dashboard over HTTP', () => {
  it('does not create a guest just to look, and works once practicing', async () => {
    const app = createApp(c);
    const look = await app.request('/api/me/dashboard?tz=-330');
    expect(look.status).toBe(200);
    expect(look.headers.get('set-cookie')).toBeNull();
    expect(((await look.json()) as { totals: { words: number } }).totals.words).toBe(0);

    const { deck, cards } = await makeDeck('FDFD', 'Food', ['밥']);
    const ans = await app.request('/api/progress', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deckId: deck.id, cardId: cards[0].id, skill: 'vocab', grade: 3, outcome: 'right' }),
    });
    const cookie = ans.headers.get('set-cookie')!.split(';')[0];
    const mine = (await (await app.request('/api/me/dashboard?tz=-330', { headers: { Cookie: cookie } })).json()) as { totals: { words: number }; decks: { code: string }[] };
    expect(mine.totals.words).toBe(1);
    expect(mine.decks[0].code).toBe('FDFD');

    const goal = await app.request('/api/me/settings', { method: 'PATCH', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ dailyGoal: 30 }) });
    expect(await goal.json()).toEqual({ settings: { dailyGoal: 30 } });
  });
});

describe('answers from the outbox', () => {
  it('stores an answer sent twice only once, and keeps the real answer time', async () => {
    const { deck, cards } = await makeDeck('FDFD', 'Food', ['밥', '물']);
    const learner = (await c.stores.users.create({ kind: 'guest', role: 'learner', displayName: 'Guest' })) as User;
    const progress = createProgressService({ decks: c.stores.decks, progress: c.stores.progress, clock: () => now });
    at('2026-12-06T10:00:00Z');
    const body = { deckId: deck.id, cardId: cards[0].id, skill: 'vocab', grade: 3, outcome: 'right', clientId: 'a1b2c3d4-0001', at: '2026-12-06T08:00:00Z' };
    const first = await progress.recordAnswer(learner, body);
    expect(first.duplicate).toBe(false);
    expect(first.state.last_review).toBe('2026-12-06T08:00:00.000Z');
    const again = await progress.recordAnswer(learner, body);
    expect(again).toEqual({ state: first.state, duplicate: true, leech: false });
    const stats = await c.stores.progress.stats(learner.id, deck.id);
    expect(stats.vocab).toEqual({ studied: 1, answers: 1 });
    // The activity map counts it on the day it was answered.
    expect((await dashboard.get(learner, 0)).activity).toEqual([{ day: '2026-12-06', answers: 1, right: 1 }]);
  });

  it('never dates an answer in the future, too far back, or before a newer review', async () => {
    const { deck, cards } = await makeDeck('FDFD', 'Food', ['밥']);
    const learner = (await c.stores.users.create({ kind: 'guest', role: 'learner', displayName: 'Guest' })) as User;
    const progress = createProgressService({ decks: c.stores.decks, progress: c.stores.progress, clock: () => now });
    at('2026-12-06T10:00:00Z');
    const base = { deckId: deck.id, cardId: cards[0].id, skill: 'vocab', grade: 3, outcome: 'right' };
    expect((await progress.recordAnswer(learner, { ...base, clientId: 'future-0001', at: '2027-01-01T00:00:00Z' })).state.last_review).toBe('2026-12-06T10:00:00.000Z');
    // A late answer from an hour ago arrives after the newer one: it is applied at the newer time, not before it.
    const late = await progress.recordAnswer(learner, { ...base, clientId: 'late-0001', at: '2026-12-06T09:00:00Z' });
    expect(late.state.last_review).toBe('2026-12-06T10:00:00.000Z');
    at('2026-12-06T12:00:00Z');
    expect((await progress.recordAnswer(learner, { ...base, clientId: 'old-00001', at: '2026-01-01T00:00:00Z' })).state.last_review).toBe('2026-12-06T12:00:00.000Z');
  });

  it('rejects malformed keys and times', async () => {
    const { deck, cards } = await makeDeck('FDFD', 'Food', ['밥']);
    const learner = (await c.stores.users.create({ kind: 'guest', role: 'learner', displayName: 'Guest' })) as User;
    const progress = createProgressService({ decks: c.stores.decks, progress: c.stores.progress });
    const base = { deckId: deck.id, cardId: cards[0].id, skill: 'vocab', grade: 3, outcome: 'right' };
    await expect(progress.recordAnswer(learner, { ...base, clientId: 'x' })).rejects.toThrow();
    await expect(progress.recordAnswer(learner, { ...base, clientId: 'has spaces in it' })).rejects.toThrow();
    await expect(progress.recordAnswer(learner, { ...base, at: 'yesterday' })).rejects.toThrow();
  });
});
