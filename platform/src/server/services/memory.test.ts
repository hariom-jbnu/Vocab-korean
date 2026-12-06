import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createContainer, type Container } from '../container';
import { createApp } from '../http/app';
import { createProgressService } from './progress';
import { createDashboardService } from './dashboard';
import { becomesLeech, leechWarningAt, newState, review, State, type SrsState } from '../../core/srs';
import { cleanOverrides, resolveRules, type RuleOverrides } from '../../core/rules';
import type { User } from '../../core/types';

let c: Container;
let dir: string;
let now: Date;
let progress: ReturnType<typeof createProgressService>;
let dashboard: ReturnType<typeof createDashboardService>;
let learner: User;

async function makeDeck(code: string, terms: string[], rules: RuleOverrides = {}) {
  const s = await c.auth.register({ username: `t_${code.toLowerCase()}`, password: 'secret123' });
  const creator = (await c.stores.creators.getByOwner(s.user.id))!;
  const deck = await c.stores.decks.create({
    creatorId: creator.id,
    code,
    title: `Deck ${code}`,
    description: '',
    targetLang: 'ko',
    sourceLang: 'en',
    scriptMeta: { script: 'Hang', direction: 'ltr', readingLabel: 'Romanization' },
    ruleOverrides: cleanOverrides(rules),
    branding: {},
    visibility: 'public',
  });
  const cards = await c.stores.decks.replaceCards(
    deck.id,
    terms.map((term) => ({ term, meaning: `m-${term}`, examples: [] })),
  );
  return { deck, cards };
}

/** A word learned long ago, in review, with `lapses` misses so far, due now. */
function reviewState(lapses: number, stability = 20): SrsState {
  const last = new Date(now.getTime() - stability * 86_400_000);
  return { ...newState(last), state: State.Review, stability, difficulty: 6, reps: 10 + lapses, lapses, scheduled_days: stability, last_review: last.toISOString(), due: now.toISOString() };
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'vocab-memory-'));
  c = createContainer({ dbFile: ':memory:', mediaDir: dir });
  now = new Date('2026-12-06T06:00:00Z');
  const clock = () => now;
  progress = createProgressService({ decks: c.stores.decks, progress: c.stores.progress, clock });
  dashboard = createDashboardService({ decks: c.stores.decks, progress: c.stores.progress, settings: c.stores.settings, clock });
  learner = (await c.stores.users.create({ kind: 'guest', role: 'learner', displayName: 'Guest' })) as User;
});
afterEach(() => {
  c.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('memory rules', () => {
  it('default to 90% retention and 8 lapses, and are clamped to safe ranges', () => {
    expect(resolveRules({}).memory).toEqual({ retention: 0.9, leechLapses: 8 });
    expect(resolveRules({ memory: { retention: 0.5, leechLapses: 2.4 } }).memory).toEqual({ retention: 0.8, leechLapses: 4 });
    expect(resolveRules({ memory: { retention: 0.999, leechLapses: 99 } }).memory).toEqual({ retention: 0.97, leechLapses: 20 });
    expect(resolveRules({ memory: { retention: '0.854' } }).memory.retention).toBe(0.85);
    expect(cleanOverrides({ memory: { retention: 0.9, leechLapses: 6 } })).toEqual({ memory: { leechLapses: 6 } });
  });

  it('higher retention brings a word back sooner', () => {
    const prev = reviewState(0, 10);
    const gap = (r: number) => Date.parse(review(prev, 3, now, r).due) - now.getTime();
    expect(gap(0.97)).toBeLessThan(gap(0.9));
    expect(gap(0.9)).toBeLessThan(gap(0.8));
  });

  it('the deck retention is used when saving answers', async () => {
    const strict = await makeDeck('HIGH', ['밥'], { memory: { retention: 0.97 } });
    const relaxed = await makeDeck('LOWW', ['밥'], { memory: { retention: 0.8 } });
    for (const d of [strict, relaxed]) await c.stores.progress.save(learner.id, d.deck.id, d.cards[0].id, 'writing', reviewState(0, 10));
    const due = async (d: typeof strict) => Date.parse((await progress.record(learner, { deckId: d.deck.id, cardId: d.cards[0].id, skill: 'writing', grade: 3, outcome: 'right' })).due);
    // Fuzz is on, but the two retentions are far enough apart that the order always holds.
    expect(await due(strict)).toBeLessThan(await due(relaxed));
  });
});

describe('leeches', () => {
  it('warn at the threshold, then every half threshold', () => {
    expect([7, 8, 9, 10, 11, 12, 16].map((n) => leechWarningAt(n))).toEqual([false, true, false, false, false, true, true]);
    expect([4, 5, 6].map((n) => leechWarningAt(n, 5))).toEqual([false, true, false]);
    expect([5, 6, 7, 8].map((n) => leechWarningAt(n, 5))).toEqual([true, false, false, true]);
  });

  it('only a miss on a word in review counts', () => {
    expect(becomesLeech(reviewState(7), 1)).toBe(true);
    expect(becomesLeech(reviewState(7), 3)).toBe(false);
    expect(becomesLeech({ ...reviewState(7), state: State.Relearning }, 1)).toBe(false);
    expect(becomesLeech(undefined, 1)).toBe(false);
  });

  it('an answer that makes a leech says so once, using the deck threshold', async () => {
    const d = await makeDeck('LEEC', ['밥', '물'], { memory: { leechLapses: 4 } });
    await c.stores.progress.save(learner.id, d.deck.id, d.cards[0].id, 'vocab', reviewState(3));
    const miss = { deckId: d.deck.id, cardId: d.cards[0].id, skill: 'vocab', grade: 1, outcome: 'wrong', clientId: 'answer-0001' };
    const first = await progress.recordAnswer(learner, miss);
    expect(first.leech).toBe(true);
    expect(first.state.lapses).toBe(4);
    // The same answer sent again by the outbox is not a second warning.
    expect((await progress.recordAnswer(learner, miss)).leech).toBe(false);
    // Missing it again while relearning is not a new lapse.
    expect((await progress.recordAnswer(learner, { ...miss, clientId: 'answer-0002' })).leech).toBe(false);
  });
});

describe('paused words', () => {
  it('leave due counts, the forecast and trouble words until resumed', async () => {
    const d = await makeDeck('PAUS', ['밥', '물']);
    for (const card of d.cards) await c.stores.progress.save(learner.id, d.deck.id, card.id, 'vocab', reviewState(9));
    for (let i = 0; i < 3; i++) await progress.record(learner, { deckId: d.deck.id, cardId: d.cards[0].id, skill: 'reading', grade: 1, outcome: 'wrong' });
    now = new Date(now.getTime() + 86_400_000);

    // Due: both words in vocab, and 밥 in reading.
    let dash = await dashboard.get(learner, 0);
    expect(dash.totals.dueNow).toBe(3);
    expect(dash.trouble.map((t) => t.term)).toEqual(['밥']);

    await progress.pause(learner, { deckId: d.deck.id, cardId: d.cards[0].id, reason: 'leech' });
    await progress.pause(learner, { deckId: d.deck.id, cardId: d.cards[0].id }); // pausing twice is fine
    dash = await dashboard.get(learner, 0);
    expect(dash.totals.dueNow).toBe(1);
    expect(dash.forecast[0].count).toBe(1);
    expect(dash.trouble).toEqual([]);
    expect(await progress.paused(learner, d.deck.id)).toEqual([d.cards[0].id]);
    const words = await progress.pausedWords(learner);
    expect(words).toEqual([expect.objectContaining({ cardId: d.cards[0].id, term: '밥', meaning: 'm-밥', deckCode: 'PAUS', reason: 'leech' })]);

    expect(await progress.resume(learner, d.cards[0].id)).toBe(true);
    expect(await progress.resume(learner, d.cards[0].id)).toBe(false);
    expect((await dashboard.get(learner, 0)).totals.dueNow).toBe(3);
  });

  it('refuses a card from another deck, follows a guest into their account, and goes when the card is deleted', async () => {
    const d = await makeDeck('MOVE', ['밥', '물']);
    const other = await makeDeck('OTHR', ['집']);
    await expect(progress.pause(learner, { deckId: d.deck.id, cardId: other.cards[0].id })).rejects.toThrow(/not found/);

    await progress.pause(learner, { deckId: d.deck.id, cardId: d.cards[0].id });
    const account = await c.auth.register({ username: 'learner1', password: 'secret123' });
    await c.stores.users.mergeUser(learner.id, account.user.id);
    expect(await c.stores.progress.pausedInDeck(account.user.id, d.deck.id)).toEqual([d.cards[0].id]);
    expect(await c.stores.progress.pausedInDeck(learner.id, d.deck.id)).toEqual([]);

    await c.stores.decks.replaceCards(d.deck.id, [{ id: d.cards[1].id, term: '물', meaning: 'water', examples: [] }]);
    expect(await c.stores.progress.pausedList(account.user.id)).toEqual([]);
  });

  it('HTTP: practice gets the paused list, answers report leeches, guests can pause', async () => {
    const app = createApp(c);
    const d = await makeDeck('HTTP', ['밥', '물']);
    const json = { 'Content-Type': 'application/json' };
    const paused = await app.request('/api/me/paused', { method: 'POST', headers: json, body: JSON.stringify({ deckId: d.deck.id, cardId: d.cards[1].id }) });
    expect(paused.status).toBe(200);
    const cookie = paused.headers.get('set-cookie')!.split(';')[0];
    const prog = (await (await app.request(`/api/progress/${d.deck.id}?skill=vocab`, { headers: { Cookie: cookie } })).json()) as { paused: string[] };
    expect(prog.paused).toEqual([d.cards[1].id]);
    const ans = (await (
      await app.request('/api/progress', {
        method: 'POST',
        headers: { ...json, Cookie: cookie },
        body: JSON.stringify({ deckId: d.deck.id, cardId: d.cards[0].id, skill: 'vocab', grade: 3, outcome: 'right' }),
      })
    ).json()) as { leech: boolean };
    expect(ans.leech).toBe(false);
    const list = (await (await app.request('/api/me/paused', { headers: { Cookie: cookie } })).json()) as { words: { term: string }[] };
    expect(list.words.map((w) => w.term)).toEqual(['물']);
    const resumed = (await (await app.request(`/api/me/paused/${d.cards[1].id}`, { method: 'DELETE', headers: { Cookie: cookie, Origin: 'http://localhost' } })).json()) as { resumed: boolean };
    expect(resumed.resumed).toBe(true);
    expect(((await (await app.request('/api/me/paused')).json()) as { words: unknown[] }).words).toEqual([]);
  });
});
