/**
 * Every import (CSV, TSV, a pasted spreadsheet, an Anki package) becomes the
 * same thing first: a table of text columns. The teacher then says what each
 * column holds (word, meaning, reading, example ...), with a guess filled in,
 * and the table turns into cards. Keeping the mapping step separate means a
 * new file format only has to produce a table.
 */
import type { Example } from '../types';

export type FieldRole =
  | 'term'
  | 'meaning'
  | 'reading'
  | 'meaningAlt'
  | 'pos'
  | 'topic'
  | 'example'
  | 'exampleTranslation'
  | 'exampleReading'
  | 'example2'
  | 'example2Translation'
  | 'writingPrompt'
  | 'ignore';

export const FIELD_ROLES: readonly FieldRole[] = [
  'term',
  'meaning',
  'reading',
  'meaningAlt',
  'pos',
  'topic',
  'example',
  'exampleTranslation',
  'exampleReading',
  'example2',
  'example2Translation',
  'writingPrompt',
  'ignore',
];

export const ROLE_LABELS: Record<FieldRole, string> = {
  term: 'Word',
  meaning: 'Meaning',
  reading: 'Reading aid',
  meaningAlt: 'Second meaning',
  pos: 'Part of speech',
  topic: 'Topic',
  example: 'Example sentence',
  exampleTranslation: 'Example translation',
  exampleReading: 'Example reading',
  example2: 'Second example',
  example2Translation: 'Second example translation',
  writingPrompt: 'Writing prompt',
  ignore: 'Skip this column',
};

export interface ImportTable {
  /** Column names from a header row or Anki field names, else "Column 1", "Column 2" ... */
  columns: string[];
  rows: string[][];
  /** True when the column names came from the file, so they can guide the guess. */
  named: boolean;
  /** A title suggestion, such as the Anki deck name or the file name. */
  title?: string;
  /** Things worth telling the teacher, such as "Removed HTML formatting". */
  notes?: string[];
  /** Roles the file itself declares for some columns (Anki's "#tags column:3"). */
  hints?: Record<number, FieldRole>;
  /** Anki: the first audio file each field refers to ([sound:x.mp3]), '' when none; same shape as rows. */
  sounds?: string[][];
  /** Anki: the first picture each field shows (<img src="x.jpg">), '' when none; same shape as rows. */
  pictures?: string[][];
}

/** One table per Anki note type: field names are the columns, tags come last. */
export interface AnkiNoteTable extends ImportTable {
  /** Note type name, e.g. "Basic" or "Korean Vocab". */
  noteType: string;
  /** Notes of this type in the package (rows may be fewer when cut at the limit). */
  count: number;
}

/** What the server reads out of an Anki package. */
export interface AnkiImport {
  /** Name of the deck holding most cards, e.g. "TOPIK I" from "Korean::TOPIK I". */
  deckName?: string;
  /** One table per note type that has notes, most notes first. */
  tables: AnkiNoteTable[];
  /** True when the package also had audio or pictures. */
  hadMedia: boolean;
  /**
   * Audio and pictures the notes refer to and where they sit in the package:
   * deck file name -> zip entry ("0", "1" ...). `compressed`: entries are
   * zstd frames (Anki 2.1.50+ exports); the server unpacks them on upload.
   */
  media?: { files: Record<string, string>; compressed: boolean };
}

/** One role per column. */
export type Mapping = FieldRole[];

export interface ImportedCard {
  term: string;
  meaning: string;
  reading?: string;
  meaningAlt?: string;
  pos?: string;
  topic?: string;
  examples: Example[];
  writingPrompt?: string;
  /** Anki: the word's audio file in the package; swapped for audioMediaId once uploaded. */
  audioFile?: string;
  audioMediaId?: string;
  /** Anki: the word's picture in the package; swapped for imageMediaId once uploaded. */
  imageFile?: string;
  imageMediaId?: string;
}

/** The same limits the server checks, so a preview never promises cards the server refuses. */
export const CARD_LIMITS = { term: 120, meaning: 300, reading: 120, meaningAlt: 300, pos: 20, topic: 60, example: 300, writingPrompt: 300 } as const;

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[_\-.:()[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Exact header names we know, after norm(). */
const EXACT: Record<string, FieldRole> = {};
const add = (role: FieldRole, names: string) => names.split('|').forEach((n) => (EXACT[norm(n)] = role));
add('term', 'term|word|words|front|expression|vocab|vocabulary|target|question|hangul|hanzi|kanji|단어|어휘|한국어|word ko|korean word|target word|foreign');
add('meaning', 'meaning|meanings|back|definition|definitions|translation|gloss|answer|meaning 1|뜻|의미|native');
add('reading', 'reading|romanization|romanisation|romaja|romaji|pinyin|pronunciation|transliteration|furigana|kana|rom|ipa|발음');
add('meaningAlt', 'meaning 2|meaning2|second meaning|meaning alt|meaningalt|alt meaning|other meaning');
add('pos', 'pos|part of speech|word class|word type|class|품사');
add('topic', 'topic|tags|tag|category|lesson|chapter|unit|theme|deck|subdeck');
add('example', 'example|examples|sentence|example sentence|example 1|sentence 1|ex|ex1|usage|예문');
add('exampleTranslation', 'example translation|sentence translation|example meaning|sentence meaning|example 1 translation|ex1 translation|example english|translation of example|example translated');
add('exampleReading', 'example reading|sentence reading|example romanization|example pronunciation|sentence romanization');
add('example2', 'example 2|sentence 2|ex2|second example');
add('example2Translation', 'example 2 translation|sentence 2 translation|ex2 translation|second example translation');
add('writingPrompt', 'writing prompt|prompt|writing task|task');
add('ignore', 'audio|sound|image|picture|id|guid|note id|notetype|note type|due|notes|note|source|frequency|rank|freq');

/** Language names as column headers: the first is the word, later ones are meanings. */
const LANGUAGE_WORDS = new Set([
  'korean',
  'japanese',
  'chinese',
  'mandarin',
  'english',
  'hindi',
  'spanish',
  'french',
  'german',
  'italian',
  'portuguese',
  'russian',
  'arabic',
  'turkish',
  'thai',
  'vietnamese',
  'indonesian',
  'bengali',
  'tamil',
  'urdu',
  'marathi',
  'nepali',
  'ukrainian',
]);
/** Languages that are usually the learner's own, so they read as a meaning even in the first column. */
const MEANING_LANGUAGES = new Set(['english', 'hindi']);

/** A guess for one header on its own, without looking at the other columns. */
export function guessRole(name: string): FieldRole | undefined {
  const n = norm(name);
  if (!n) return undefined;
  if (EXACT[n]) return EXACT[n];
  const has = (re: RegExp) => re.test(n);
  const second = /\b2\b|second/.test(n);
  if (has(/example|sentence|\bex\b|예문/)) {
    if (has(/translat|meaning|english|hindi|gloss/)) return second ? 'example2Translation' : 'exampleTranslation';
    if (has(/reading|romani[sz]|pronunc|pinyin|romaji/)) return 'exampleReading';
    if (has(/audio|sound/)) return 'ignore';
    return second ? 'example2' : 'example';
  }
  if (has(/audio|sound|image|picture|\bimg\b/)) return 'ignore';
  if (has(/romani[sz]|pronunc|reading|pinyin|romaji|transliter|furigana/)) return 'reading';
  if (has(/part of speech|\bpos\b|word class/)) return 'pos';
  if (has(/meaning|definition|translat|gloss|\bback\b/)) return second ? 'meaningAlt' : 'meaning';
  if (has(/word|vocab|\bfront\b|term|expression|hangul|kanji|hanzi/)) return 'term';
  if (has(/tag|topic|category|lesson|chapter/)) return 'topic';
  return undefined;
}

/** True when a cell reads like a column name rather than data, for header-row detection. */
export function looksLikeColumnName(cell: string): boolean {
  const n = norm(cell);
  return !!n && n.length <= 40 && (guessRole(cell) !== undefined || LANGUAGE_WORDS.has(n));
}

/** Where a second column of the same kind goes. */
const NEXT: Partial<Record<FieldRole, FieldRole>> = { meaning: 'meaningAlt', example: 'example2', exampleTranslation: 'example2Translation' };

/** Order used for unnamed columns: the same order as the one-card-per-line text. */
const POSITIONAL: FieldRole[] = ['term', 'meaning', 'reading', 'example', 'exampleTranslation', 'meaningAlt', 'writingPrompt'];

const LATIN_LETTER = /\p{Script=Latin}/u;
const LETTER = /\p{L}/u;

/** Share of non-empty cells in a column whose letters are mostly not Latin. */
function nonLatinShare(rows: readonly string[][], col: number): number {
  let seen = 0;
  let hits = 0;
  for (const r of rows.slice(0, 50)) {
    const letters = [...(r[col] ?? '')].filter((ch) => LETTER.test(ch));
    if (!letters.length) continue;
    seen++;
    if (letters.filter((ch) => !LATIN_LETTER.test(ch)).length > letters.length / 2) hits++;
  }
  return seen ? hits / seen : 0;
}

/** A first guess at what each column holds. The teacher can change any of it. */
export function guessMapping(table: Pick<ImportTable, 'columns' | 'rows' | 'named' | 'hints'>): Mapping {
  const n = table.columns.length;
  const mapping: Mapping = Array(n).fill('ignore');
  const used = new Set<FieldRole>();
  const take = (i: number, role: FieldRole | undefined) => {
    let r = role;
    while (r && r !== 'ignore' && used.has(r)) r = NEXT[r];
    if (!r || (r !== 'ignore' && used.has(r))) return false;
    mapping[i] = r;
    if (r !== 'ignore') used.add(r);
    return true;
  };
  const hinted = new Set<number>();
  for (const [k, role] of Object.entries(table.hints ?? {})) {
    const i = Number(k);
    if (i >= 0 && i < n && take(i, role)) hinted.add(i);
  }

  if (table.named) {
    const languageCols: number[] = [];
    table.columns.forEach((name, i) => {
      if (hinted.has(i)) return;
      const n2 = norm(name);
      if (LANGUAGE_WORDS.has(n2) || LANGUAGE_WORDS.has(n2.replace(/ (word|meaning|translation)$/, ''))) languageCols.push(i);
      else take(i, guessRole(name));
    });
    // "Korean, English, Hindi": the word is the column in a non-Latin script or the first non-English one.
    if (languageCols.length) {
      if (!used.has('term')) {
        const scored = languageCols.map((i) => ({ i, share: nonLatinShare(table.rows, i), mean: MEANING_LANGUAGES.has(norm(table.columns[i]).split(' ')[0]) }));
        const pick = scored.find((s) => s.share > 0.5) ?? scored.find((s) => !s.mean) ?? scored[0];
        take(pick.i, 'term');
      }
      for (const i of languageCols) if (mapping[i] === 'ignore') take(i, 'meaning');
    }
    // Anki's basic note type is Front/Back; a file may name only some columns.
    if (!used.has('term') || !used.has('meaning')) {
      table.columns.forEach((_, i) => {
        if (mapping[i] !== 'ignore' || (used.has('term') && used.has('meaning'))) return;
        if (guessRole(table.columns[i]) === 'ignore') return;
        take(i, used.has('term') ? 'meaning' : 'term');
      });
    }
    return mapping;
  }

  const free = table.columns.map((_, i) => i).filter((i) => !hinted.has(i));
  free.forEach((i, k) => k < POSITIONAL.length && take(i, POSITIONAL[k]));
  // "water, 물": if a later column is clearly in another script and the first is not, that column is the word.
  const [a, ...rest] = free;
  if (a !== undefined && mapping[a] === 'term' && nonLatinShare(table.rows, a) < 0.2) {
    const other = rest.find((i) => nonLatinShare(table.rows, i) > 0.6);
    if (other !== undefined) [mapping[a], mapping[other]] = [mapping[other], mapping[a]];
  }
  return mapping;
}

/** Why a mapping cannot make cards, or null when it can. */
export function mappingProblem(mapping: Mapping): string | null {
  if (!mapping.includes('term')) return 'Choose which column holds the word.';
  if (!mapping.includes('meaning')) return 'Choose which column holds the meaning.';
  const seen = new Set<FieldRole>();
  for (const r of mapping) {
    if (r === 'ignore') continue;
    if (seen.has(r)) return `Two columns are set to "${ROLE_LABELS[r]}". Pick one.`;
    seen.add(r);
  }
  return null;
}

const POS_ALIASES: Record<string, string> = {
  n: 'noun',
  noun: 'noun',
  nouns: 'noun',
  명사: 'noun',
  名詞: 'noun',
  名词: 'noun',
  v: 'verb',
  vb: 'verb',
  verb: 'verb',
  verbs: 'verb',
  동사: 'verb',
  動詞: 'verb',
  动词: 'verb',
  adj: 'adjective',
  a: 'adjective',
  adjective: 'adjective',
  형용사: 'adjective',
  形容詞: 'adjective',
  形容词: 'adjective',
  adv: 'adverb',
  adverb: 'adverb',
  부사: 'adverb',
  副詞: 'adverb',
  副词: 'adverb',
  pron: 'pronoun',
  pronoun: 'pronoun',
  대명사: 'pronoun',
  num: 'number',
  numeral: 'number',
  수사: 'number',
  phrase: 'phrase',
  expression: 'phrase',
  표현: 'phrase',
};

export function normalizePos(raw: string): string | undefined {
  const s = raw.trim().toLowerCase().replace(/\.$/, '');
  if (!s) return undefined;
  return POS_ALIASES[s] ?? (s.length <= CARD_LIMITS.pos ? s : undefined);
}

/** Anki tags look like "korean::lesson_03 food": keep the first tag's last part, readable. */
export function topicFromTags(raw: string): string | undefined {
  const first = raw.trim().split(/\s+/)[0];
  if (!first) return undefined;
  return first.split('::').pop()!.replace(/_/g, ' ').trim() || undefined;
}

export interface ConvertResult {
  cards: ImportedCard[];
  /** Rows that made no card. `row` counts data rows from 1. */
  skipped: { row: number; reason: string }[];
  /** Cards with a field cut to fit the limits. */
  shortened: number;
  /** Words that appear more than once (all copies are kept). */
  duplicates: number;
}

const clip = (s: string, max: number, mark: () => void) => {
  if (s.length <= max) return s;
  mark();
  return `${s.slice(0, max - 1).trimEnd()}…`;
};

/** Where a word's own audio or picture is most likely: the word's field first, never an example sentence's. */
const WORD_ROLES: FieldRole[] = ['term', 'reading', 'meaning', 'meaningAlt'];
const SENTENCE_ROLES = new Set<FieldRole>(['example', 'exampleTranslation', 'exampleReading', 'example2', 'example2Translation', 'writingPrompt']);

function wordFile(files: readonly string[] | undefined, mapping: Mapping, idx: Record<FieldRole, number>): string | undefined {
  if (!files?.length) return undefined;
  for (const role of WORD_ROLES) if (idx[role] >= 0 && files[idx[role]]) return files[idx[role]];
  // Often a field of its own ("Audio", "Picture"), which the mapping ignores.
  return files.find((s, i) => s && !SENTENCE_ROLES.has(mapping[i]));
}

export function tableToCards(table: Pick<ImportTable, 'rows' | 'columns' | 'sounds' | 'pictures'>, mapping: Mapping): ConvertResult {
  const col = (role: FieldRole) => mapping.indexOf(role);
  const idx = Object.fromEntries(FIELD_ROLES.map((r) => [r, col(r)])) as Record<FieldRole, number>;
  // Anki tags ("korean::lesson_03 food") become a readable topic; a plain topic column is kept as it is.
  const tagsAreTopics = idx.topic >= 0 && /^tags?$/i.test((table.columns[idx.topic] ?? '').trim());
  const cards: ImportedCard[] = [];
  const skipped: ConvertResult['skipped'] = [];
  const seen = new Set<string>();
  let shortened = 0;
  let duplicates = 0;

  table.rows.forEach((row, i) => {
    const get = (role: FieldRole) => (idx[role] >= 0 ? (row[idx[role]] ?? '').trim() : '');
    if (row.every((c) => !c.trim())) return;
    const term = get('term');
    const meaning = get('meaning');
    if (!term) return void skipped.push({ row: i + 1, reason: 'No word in this row.' });
    if (!meaning) return void skipped.push({ row: i + 1, reason: `No meaning for “${term.slice(0, 40)}”.` });
    if (term.length > CARD_LIMITS.term) return void skipped.push({ row: i + 1, reason: `The word is longer than ${CARD_LIMITS.term} characters.` });

    let cut = false;
    const mark = () => (cut = true);
    const opt = (role: FieldRole, max: number) => {
      const v = get(role);
      return v ? clip(v, max, mark) : undefined;
    };
    const examples: Example[] = [];
    const ex1 = opt('example', CARD_LIMITS.example);
    if (ex1) examples.push({ text: ex1, translation: opt('exampleTranslation', CARD_LIMITS.example), reading: opt('exampleReading', CARD_LIMITS.example) });
    const ex2 = opt('example2', CARD_LIMITS.example);
    if (ex2) examples.push({ text: ex2, translation: opt('example2Translation', CARD_LIMITS.example) });
    for (const e of examples) for (const k of ['translation', 'reading'] as const) if (e[k] === undefined) delete e[k];

    const topicRaw = get('topic');
    const card: ImportedCard = {
      term,
      meaning: clip(meaning, CARD_LIMITS.meaning, mark),
      reading: opt('reading', CARD_LIMITS.reading),
      meaningAlt: opt('meaningAlt', CARD_LIMITS.meaningAlt),
      pos: normalizePos(get('pos')),
      topic: topicRaw ? clip((tagsAreTopics ? topicFromTags(topicRaw) : topicRaw) ?? '', CARD_LIMITS.topic, mark) || undefined : undefined,
      examples,
      writingPrompt: opt('writingPrompt', CARD_LIMITS.writingPrompt),
      audioFile: wordFile(table.sounds?.[i], mapping, idx),
      imageFile: wordFile(table.pictures?.[i], mapping, idx),
    };
    for (const k of Object.keys(card) as (keyof ImportedCard)[]) if (card[k] === undefined) delete card[k];
    if (cut) shortened++;
    if (seen.has(term)) duplicates++;
    seen.add(term);
    cards.push(card);
  });
  return { cards, skipped, shortened, duplicates };
}

/** Decks one import may create: the same as the hourly deck-creation limit. */
export const MAX_IMPORT_PARTS = 10;

/**
 * Split a long list into decks of at most `size` cards and, when `maxBytes`
 * is given, at most that many bytes of JSON per request.
 */
export function chunkCards<T>(cards: readonly T[], size: number, maxBytes = Infinity, bytesOf: (c: T) => number = () => 0): T[][] {
  const parts: T[][] = [];
  let part: T[] = [];
  let bytes = 0;
  for (const c of cards) {
    const b = bytesOf(c);
    if (part.length && (part.length >= size || bytes + b > maxBytes)) {
      parts.push(part);
      part = [];
      bytes = 0;
    }
    part.push(c);
    bytes += b;
  }
  if (part.length) parts.push(part);
  return parts;
}

/** "Food words (2 of 3)", kept within the 80-character title limit. */
export function partTitle(title: string, index: number, total: number): string {
  if (total <= 1) return title.slice(0, 80);
  const suffix = ` (${index + 1} of ${total})`;
  return `${title.slice(0, 80 - suffix.length).trimEnd()}${suffix}`;
}

const SCRIPT_LANG: [RegExp, string][] = [
  [/\p{Script=Hangul}/u, 'ko'],
  [/[\p{Script=Hiragana}\p{Script=Katakana}]/u, 'ja'],
  [/\p{Script=Han}/u, 'zh'],
  [/\p{Script=Devanagari}/u, 'hi'],
  [/\p{Script=Cyrillic}/u, 'ru'],
  [/\p{Script=Arabic}/u, 'ar'],
  [/\p{Script=Thai}/u, 'th'],
  [/\p{Script=Bengali}/u, 'bn'],
  [/\p{Script=Tamil}/u, 'ta'],
];

/**
 * The language a list of words is probably in, from its script. Latin script
 * could be many languages, so it gives no answer there. Kana anywhere means
 * Japanese even though most Japanese words also use Han characters.
 */
export function guessLangFromText(samples: readonly string[]): string | undefined {
  const counts = new Map<string, number>();
  let total = 0;
  for (const s of samples.slice(0, 200)) {
    if (!s.trim()) continue;
    total++;
    const found = SCRIPT_LANG.filter(([re]) => re.test(s)).map(([, l]) => l);
    const lang = found.includes('ja') ? 'ja' : found[0];
    if (lang) counts.set(lang, (counts.get(lang) ?? 0) + 1);
  }
  if (!total) return undefined;
  const [best] = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  if (!best || best[1] < total / 2) return undefined;
  // A list with any kana is Japanese, even when most words are kanji only.
  if (best[0] === 'zh' && (counts.get('ja') ?? 0) > 0) return 'ja';
  return best[0];
}
