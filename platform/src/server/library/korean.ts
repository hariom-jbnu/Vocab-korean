/**
 * Imports the curated Korean list as built-in decks owned by a library
 * creator (/@korean):
 *
 *   KR2K   Korean 2000: all words, in the mixed learning order
 *   KD23…  one deck per study image (20 topic decks)
 *   KC23…  one deck per common-word part (9 decks)
 *
 * Safe to run again: decks are updated in place, and cards keep their ids
 * (matched by the Korean word), so learners keep their progress.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CODE_ALPHABET, generateUniqueCode, isBlockedCode } from '../../core/code';
import { mixedOrder, parsePlan, partTitle, toLibraryCard, type LibraryCard, type ParseProblem, type PlanPart } from '../../core/library/koreanPlan';
import type { RuleOverrides } from '../../core/rules';
import { defaultScriptMeta } from '../../core/script';
import { isValidSlug } from '../../core/tenant';
import type { Branding, Card, Creator } from '../../core/types';
import type { Container } from '../container';
import type { NewCard } from '../ports';

export const LIBRARY_USERNAME = 'korean_library';
export const LIBRARY_SLUGS = ['korean', 'vocab-korean', 'korean-library'];
export const MASTER_CODE = 'KR2K';
export const LIBRARY_BRANDING: Branding = { title: 'Vocab Korean', note: '2,000 words with Hindi and English meanings and two example sentences each', badge: 'TOPIK I', color: '#0f766e' };

/** Read every day-NN.txt and fill-NN.txt in a folder. */
export function readPlanFolder(dir: string): Record<string, string> {
  const files: Record<string, string> = {};
  for (const name of readdirSync(dir)) if (/^(day|fill)-\d+\.txt$/.test(name)) files[name] = readFileSync(join(dir, name), 'utf8');
  return files;
}

/** Fixed, readable codes for the parts: day 1 -> KD23, common part 2 -> KC24. */
export function partCode(part: Pick<PlanPart, 'source' | 'index'>): string {
  const n = part.index;
  return `K${part.source === 'image' ? 'D' : 'C'}${CODE_ALPHABET[Math.floor(n / CODE_ALPHABET.length) % CODE_ALPHABET.length]}${CODE_ALPHABET[n % CODE_ALPHABET.length]}`;
}

/** Give each new card the id of the existing card with the same word (in order, for words spelled the same). */
export function keepCardIds(next: readonly LibraryCard[], existing: readonly Card[]): NewCard[] {
  const pool = new Map<string, string[]>();
  for (const c of existing) pool.set(c.term, [...(pool.get(c.term) ?? []), c.id]);
  return next.map((c) => {
    const ids = pool.get(c.term);
    const id = ids?.shift();
    return id ? { ...c, id } : { ...c };
  });
}

export interface ImportedDeck {
  code: string;
  title: string;
  cards: number;
  action: 'created' | 'updated';
}

export interface ImportReport {
  creator: Pick<Creator, 'slug' | 'displayName'>;
  words: number;
  decks: ImportedDeck[];
  problems: ParseProblem[];
}

export async function importKoreanLibrary(c: Container, files: Record<string, string>, opts: { parts?: boolean } = {}): Promise<ImportReport> {
  const plan = parsePlan(files);
  if (!plan.words.length) throw new Error('No words found. Point the import at the folder with day-01.txt … fill-09.txt.');
  const { users, creators, decks } = c.stores;

  // 1. The library's own account: a member with no password, so nobody can sign in as it.
  let owner = await users.getByUsername(LIBRARY_USERNAME);
  if (!owner) owner = await users.create({ kind: 'member', role: 'learner', username: LIBRARY_USERNAME, displayName: 'Vocab Korean' });

  // 2. Its creator page.
  let creator = await creators.getByOwner(owner.id);
  if (!creator) {
    let slug = LIBRARY_SLUGS[0];
    for (const s of LIBRARY_SLUGS) if (isValidSlug(s) && !(await creators.getBySlug(s))) {
      slug = s;
      break;
    }
    creator = await creators.create({ slug, displayName: 'Vocab Korean', ownerUserId: owner.id, branding: LIBRARY_BRANDING });
  } else {
    creator = (await creators.update(creator.id, { displayName: 'Vocab Korean', branding: LIBRARY_BRANDING }))!;
  }
  const mine = creator;

  async function upsert(code: string, input: { title: string; description: string; rules?: RuleOverrides; branding?: Branding }, cards: LibraryCard[]): Promise<ImportedDeck> {
    const fields = {
      title: input.title,
      description: input.description,
      targetLang: 'ko',
      sourceLang: 'hi',
      altLang: 'en',
      scriptMeta: defaultScriptMeta('ko'),
      ruleOverrides: input.rules ?? {},
      branding: input.branding ?? {},
      visibility: 'public' as const,
    };
    let deck = await decks.getByCode(code);
    // Someone else already owns this code: find ours by title, or make a new code.
    if (deck && deck.creatorId !== mine.id) deck = (await decks.listByCreator(mine.id, { includeHidden: true })).find((d) => d.title === input.title) ?? null;
    let action: ImportedDeck['action'] = 'updated';
    if (deck) {
      deck = (await decks.update(deck.id, fields))!;
    } else {
      const free = !isBlockedCode(code) && !(await decks.codeExists(code)) ? code : await generateUniqueCode((x) => decks.codeExists(x));
      deck = await decks.create({ ...fields, creatorId: mine.id, code: free });
      action = 'created';
    }
    const existing = await decks.listCards(deck.id, { includeHidden: true });
    const saved = await decks.replaceCards(deck.id, keepCardIds(cards, existing));
    return { code: deck.code, title: deck.title, cards: saved.length, action };
  }

  const out: ImportedDeck[] = [];
  out.push(
    await upsert(
      MASTER_CODE,
      {
        title: 'Korean 2000: Hindi + English',
        description: `All ${plan.words.length.toLocaleString('en')} words: about 1,000 from the study images and 1,000 common TOPIK I words, each with romanization, Hindi and English meanings and two example sentences. New words come in a mixed order, so one topic's words are never learned all at once.`,
        rules: { wordsPerSession: 15 },
        branding: { badge: 'TOPIK I', note: '2,000 words' },
      },
      mixedOrder(plan.words).map(toLibraryCard)
    )
  );

  if (opts.parts !== false) {
    for (const part of plan.parts) {
      if (!part.words.length) continue;
      const kind = part.source === 'image' ? `the study image for day ${part.index}` : `common TOPIK I words, part ${part.index}`;
      out.push(
        await upsert(
          partCode(part),
          { title: partTitle(part), description: `${part.words.length} words from ${kind}, with Hindi and English meanings and example sentences.`, branding: { badge: 'TOPIK I', note: part.topic ?? 'Common words' } },
          part.words.map(toLibraryCard)
        )
      );
    }
  }

  return { creator: { slug: mine.slug, displayName: mine.displayName }, words: plan.words.length, decks: out, problems: plan.problems };
}
