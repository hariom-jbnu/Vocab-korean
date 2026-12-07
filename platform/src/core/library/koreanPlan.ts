/**
 * The curated 2,000-word Korean list from the Korean app (`data/plan/*.txt`),
 * turned into platform cards. Pure functions: no files, no database.
 *
 * File format, one word per line ("#" lines are comments):
 *   ko|romanization|hindi|english|example 1 ko|example 1 hi|example 2 ko|example 2 hi
 * A "#2" after the Korean marks a second word with the same spelling (눈 snow, 눈#2 eye).
 * day-NN files come from the study images (one topic each); fill-NN files are
 * common TOPIK I words.
 */
import type { Example } from '../types';

export interface PlanWord {
  /** Unique within the list, e.g. "눈#2". */
  key: string;
  term: string;
  reading: string;
  hindi: string;
  english: string;
  examples: Example[];
  source: 'image' | 'common';
  /** The file it came from, e.g. "day-03". */
  part: string;
  /** For image words: the topic named in the file header, e.g. "Family". */
  topic?: string;
}

export interface PlanPart {
  /** "day-03" or "fill-02". */
  id: string;
  source: 'image' | 'common';
  /** 1-based number within its source. */
  index: number;
  topic?: string;
  words: PlanWord[];
}

const FIELDS = 8;

/**
 * Short English names for the twenty study images. The file headers copy the
 * image titles, which mix Hindi and English and repeat "Day N"; these read
 * well as deck titles and topics.
 */
export const DAY_TOPICS: Record<number, string> = {
  1: 'First 100 words',
  2: 'Short verbs',
  3: 'Adjectives',
  4: 'Vegetables and household items',
  5: 'Restaurant, hotel, food and drink',
  6: 'Electronics',
  7: 'Nature',
  8: 'Conversation, jobs and the workplace',
  9: 'Nouns',
  10: 'Time, days and months',
  11: 'Basic verbs',
  12: 'Transport, directions and weather',
  13: 'Numbers 1 to 100',
  14: 'Basic verbs 2',
  15: 'Daily routine and habits',
  16: 'Food and Korean cuisine',
  17: 'Fruits, vegetables and groceries',
  18: 'Family and relatives',
  19: 'Body and health',
  20: 'Clothes and accessories',
};

/** The topic in a day file's first comment: `# Source: image/day-3.png "Day 3: Family"` -> "Family". */
export function topicFromHeader(text: string): string | undefined {
  const firstComment = text.split('\n').find((l) => l.startsWith('#'));
  const quoted = firstComment?.match(/"([^"]+)"/)?.[1];
  if (!quoted) return undefined;
  return quoted.replace(/^Day\s+\d+\s*:?\s*/i, '').trim() || undefined;
}

export interface ParseProblem {
  part: string;
  line: number;
  message: string;
}

/** Parse one file. Bad lines are reported, not silently dropped. */
export function parsePlanPart(fileName: string, text: string): { part: PlanPart; problems: ParseProblem[] } {
  const id = (fileName.split('/').pop() ?? fileName).replace(/\.txt$/, '');
  const source: PlanWord['source'] = id.startsWith('day-') ? 'image' : 'common';
  const index = Number(id.match(/(\d+)$/)?.[1] ?? 0);
  const topic = source === 'image' ? (DAY_TOPICS[index] ?? topicFromHeader(text)) : undefined;
  const words: PlanWord[] = [];
  const problems: ParseProblem[] = [];

  text.split('\n').forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const f = line.split('|').map((s) => s.trim());
    if (f.length !== FIELDS) return problems.push({ part: id, line: i + 1, message: `expected ${FIELDS} fields, found ${f.length}` });
    const [key, reading, hindi, english, ko1, hi1, ko2, hi2] = f;
    if (!key || !hindi || !english) return problems.push({ part: id, line: i + 1, message: 'Korean, Hindi and English are required' });
    const examples = [
      { text: ko1, translation: hi1 },
      { text: ko2, translation: hi2 },
    ].filter((e) => e.text);
    words.push({ key, term: key.replace(/#\d+$/, ''), reading, hindi, english, examples, source, part: id, ...(topic ? { topic } : {}) });
  });
  return { part: { id, source, index, topic, words }, problems };
}

/**
 * Parse every file, day files first, then fill files, each in number order.
 * A word listed twice keeps its first place.
 */
export function parsePlan(files: Record<string, string>): { parts: PlanPart[]; words: PlanWord[]; problems: ParseProblem[] } {
  const names = Object.keys(files)
    .filter((n) => /(?:^|\/)(day|fill)-\d+\.txt$/.test(n))
    .sort((a, b) => {
      const ka = a.split('/').pop()!;
      const kb = b.split('/').pop()!;
      return ka.startsWith('day-') === kb.startsWith('day-') ? ka.localeCompare(kb, 'en', { numeric: true }) : ka.startsWith('day-') ? -1 : 1;
    });
  const seen = new Set<string>();
  const parts: PlanPart[] = [];
  const problems: ParseProblem[] = [];
  for (const name of names) {
    const r = parsePlanPart(name, files[name]);
    problems.push(...r.problems);
    const words = r.part.words.filter((w) => (seen.has(w.key) ? false : (seen.add(w.key), true)));
    parts.push({ ...r.part, words });
  }
  return { parts, words: parts.flatMap((p) => p.words), problems };
}

/** Deterministic shuffle (mulberry32), so the same seed always gives the same order. */
export function seededShuffle<T>(items: readonly T[], seed: number): T[] {
  let a = seed >>> 0;
  const rand = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Spread two lists evenly through each other, keeping each list's order. */
export function interleave<T>(a: readonly T[], b: readonly T[]): T[] {
  const out: T[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    const pa = i < a.length ? (i + 0.5) / a.length : Infinity;
    const pb = j < b.length ? (j + 0.5) / b.length : Infinity;
    if (pa <= pb) out.push(a[i++]);
    else out.push(b[j++]);
  }
  return out;
}

/**
 * The order new words arrive in the full deck: image words and common words
 * each shuffled, then spread through each other. A topic's words are never
 * learned all together, because related words learned at the same time get
 * confused (Tinkham 1993; Nakata & Suzuki 2019; see docs/learning-research.md).
 */
export function mixedOrder(words: readonly PlanWord[], seed = 2000): PlanWord[] {
  const images = seededShuffle(
    words.filter((w) => w.source === 'image'),
    seed
  );
  const common = seededShuffle(
    words.filter((w) => w.source === 'common'),
    seed + 1
  );
  return interleave(images, common);
}

/** Part of speech from the English gloss: "to go" is a verb, other 다-words are adjectives. */
export function koreanPos(term: string, english: string): 'verb' | 'adjective' | 'noun' | 'other' {
  const en = english.trim().toLowerCase();
  if (term.endsWith('다')) return en.startsWith('to ') && !en.startsWith('to be ') ? 'verb' : 'adjective';
  // Adverbs and particles rarely look like nouns in English: "sometimes", "quickly", "very".
  if (/(ly|times)$/.test(en.split(',')[0].trim()) || /^(very|too|also|already|still|just|only|again|always|never|often|maybe|together|now|soon)\b/.test(en)) return 'other';
  return 'noun';
}

export interface LibraryCard {
  term: string;
  reading?: string;
  meaning: string;
  meaningAlt?: string;
  pos?: string;
  topic?: string;
  examples: Example[];
}

/** A plan word as a platform card: Hindi meaning first (the examples are in Hindi), English second. */
export function toLibraryCard(w: PlanWord): LibraryCard {
  return {
    term: w.term,
    reading: w.reading || undefined,
    meaning: w.hindi,
    meaningAlt: w.english,
    pos: koreanPos(w.term, w.english),
    topic: w.topic ?? (w.source === 'common' ? 'Common words' : undefined),
    examples: w.examples,
  };
}

/** A readable title for a part: "Day 3: Family" or "Everyday words 2". */
export function partTitle(p: PlanPart): string {
  if (p.source === 'image') return `Korean day ${p.index}${p.topic ? `: ${p.topic}` : ''}`;
  return `Korean common words ${p.index}`;
}
