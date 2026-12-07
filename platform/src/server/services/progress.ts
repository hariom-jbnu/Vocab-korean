/**
 * Saves answers: applies FSRS to the card for this learner and skill, and
 * keeps a log of every answer.
 */
import { z } from 'zod';
import { capRecognition } from '../../core/quiz';
import { resolveRules } from '../../core/rules';
import { becomesLeech, review, type Grade, type SrsState } from '../../core/srs';
import { SKILL_MODES, type SkillMode, type User } from '../../core/types';
import type { PausedWord } from '../../core/dashboard';
import type { DeckStore, ProgressStore } from '../ports';
import { DeckError, parseOrThrow } from './decks';

export const answerSchema = z.object({
  deckId: z.string(),
  cardId: z.string(),
  skill: z.enum(SKILL_MODES as [SkillMode, ...SkillMode[]]),
  grade: z.number().int().min(1).max(4).describe('FSRS grade: 1 again, 2 hard, 3 good, 4 easy.'),
  outcome: z.enum(['right', 'wrong', 'dontKnow', 'near']).describe('What happened; "near" is a one-letter slip.'),
  ms: z.number().int().min(0).max(3_600_000).optional().describe('Time to answer, in milliseconds.'),
  /** Idempotency key: the browser's outbox may send the same answer again after a dropped connection. */
  clientId: z
    .string()
    .regex(/^[A-Za-z0-9_-]{8,64}$/)
    .optional()
    .describe('Idempotency key: the same answer sent twice is stored once.'),
  /** When the learner answered (answers sent later from the outbox keep their real time). */
  at: z.iso.datetime({ offset: true }).optional().describe('When the learner answered; clamped to the last 30 days and never in the future.'),
  /** On a shared device, the outbox names the account that gave the answer. */
  forUser: z.string().max(64).optional().describe('The account that gave this answer. If this browser is signed in as anyone else (or nobody), nothing is stored and the answer is refused with 409.'),
});

export const pauseSchema = z.object({ deckId: z.string(), cardId: z.string(), reason: z.enum(['leech', 'manual']).default('manual') });

export type { PausedWord };

/** How far back a queued answer may be dated; older ones count as answered now. */
export const MAX_ANSWER_AGE_MS = 30 * 86_400_000;

/** The answer's time, kept within sane bounds: never in the future, never more than 30 days old. */
export function answerTime(at: string | undefined, now: Date): Date {
  if (!at) return now;
  const t = Date.parse(at);
  if (!Number.isFinite(t) || t > now.getTime() || t < now.getTime() - MAX_ANSWER_AGE_MS) return now;
  return new Date(t);
}

export function createProgressService(deps: { decks: DeckStore; progress: ProgressStore; clock?: () => Date }) {
  const { decks, progress, clock = () => new Date() } = deps;

  /** Apply one answer. Sending the same clientId again changes nothing and says `duplicate`. */
  async function recordAnswer(user: User, input: unknown): Promise<{ state: SrsState; duplicate: boolean; leech: boolean }> {
    const a = parseOrThrow(answerSchema, input);
    const card = await decks.getCard(a.cardId);
    if (!card || card.deckId !== a.deckId) throw new DeckError('Card not found.', 404);
    // The deck's teacher sets how well words should be remembered and when a word counts as a leech.
    const { memory } = resolveRules((await decks.getById(a.deckId))?.ruleOverrides);
    const answeredAt = answerTime(a.at, clock());
    let leech = false;
    const result = await progress.applyAnswer(
      { userId: user.id, deckId: a.deckId, cardId: a.cardId, skill: a.skill, outcome: a.outcome, grade: a.grade, ms: a.ms, at: answeredAt, clientId: a.clientId },
      (prev) => {
        // An answer that arrives late must not go back in time past a newer review of the same card.
        const last = prev?.last_review ? Date.parse(prev.last_review) : -Infinity;
        const t = last > answeredAt.getTime() ? new Date(last) : answeredAt;
        leech = becomesLeech(prev ?? undefined, a.grade as Grade, memory.leechLapses);
        // Only producing the word (writing) earns gaps over a week.
        return capRecognition(review(prev ?? undefined, a.grade as Grade, t, memory.retention), a.skill === 'writing', t);
      },
    );
    if (!result.state) throw new DeckError('Card not found.', 404);
    return { state: result.state, duplicate: result.duplicate, leech: leech && !result.duplicate };
  }

  return {
    async load(user: User, deckId: string, skill: SkillMode): Promise<Record<string, SrsState>> {
      return Object.fromEntries(await progress.getForDeck(user.id, deckId, skill));
    },

    /** Apply one answer. Sending the same clientId again changes nothing and says `duplicate`. */
    recordAnswer,

    async record(user: User, input: unknown): Promise<SrsState> {
      return (await recordAnswer(user, input)).state;
    },

    stats: (user: User, deckId: string) => progress.stats(user.id, deckId),

    /** Words this learner paused in a deck; practice leaves them out. */
    paused: (user: User, deckId: string) => progress.pausedInDeck(user.id, deckId),

    async pause(user: User, input: unknown): Promise<void> {
      const p = parseOrThrow(pauseSchema, input);
      const card = await decks.getCard(p.cardId);
      if (!card || card.deckId !== p.deckId) throw new DeckError('Card not found.', 404);
      await progress.pause(user.id, p.deckId, p.cardId, p.reason, clock());
    },

    /** Bring a paused word back. Resuming a word that is not paused is fine. */
    async resume(user: User, cardId: string): Promise<boolean> {
      return progress.resume(user.id, cardId);
    },

    async pausedWords(user: User): Promise<PausedWord[]> {
      const out: PausedWord[] = [];
      const deckCache = new Map<string, Awaited<ReturnType<DeckStore['getById']>>>();
      for (const r of await progress.pausedList(user.id)) {
        const card = await decks.getCard(r.cardId);
        if (!deckCache.has(r.deckId)) deckCache.set(r.deckId, await decks.getById(r.deckId));
        const deck = deckCache.get(r.deckId);
        if (!card || !deck) continue;
        out.push({ ...r, term: card.term, meaning: card.meaning, deckTitle: deck.title, deckCode: deck.code });
      }
      return out;
    },
  };
}

export type ProgressService = ReturnType<typeof createProgressService>;
