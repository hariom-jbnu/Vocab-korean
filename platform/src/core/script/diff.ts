/**
 * Spelling feedback: line a typed answer up against the expected word and
 * say exactly what differs, so "wrong" becomes "the final ㅇ, not ㅁ".
 *
 * Units are compared after the script's own normalization (case, accents,
 * NFC), aligned with an edit-distance backtrace, and spaces in the expected
 * answer are kept for display without counting as letters.
 */
import { decompose, isSyllable } from './hangul';

export type DiffKind = 'same' | 'wrong' | 'missing' | 'extra' | 'space';

export interface DiffPart {
  kind: DiffKind;
  /** The expected unit ('' for an extra one). */
  want: string;
  /** What the learner typed here ('' for a missing one). */
  got: string;
}

export interface SpellingDiff {
  parts: DiffPart[];
  /** Short explanations of the differences, worst first, at most a few. */
  notes: string[];
}

type Step = { want?: string; got?: string };

/** Align two unit lists (Levenshtein with backtrace). `same` decides when two units match. */
export function alignUnits(want: readonly string[], got: readonly string[], same: (a: string, b: string) => boolean = (a, b) => a === b): Step[] {
  const n = want.length;
  const m = got.length;
  const d: number[][] = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: m + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (same(want[i - 1], got[j - 1]) ? 0 : 1));
    }
  }
  const steps: Step[] = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && d[i][j] === d[i - 1][j - 1] + (same(want[i - 1], got[j - 1]) ? 0 : 1)) {
      steps.push({ want: want[i - 1], got: got[j - 1] });
      i--;
      j--;
    } else if (i > 0 && d[i][j] === d[i - 1][j] + 1) {
      steps.push({ want: want[i - 1] });
      i--;
    } else {
      steps.push({ got: got[j - 1] });
      j--;
    }
  }
  return steps.reverse();
}

const isSpace = (u: string) => /^\s+$/.test(u);

/**
 * Build the diff over display units. With `spacesAreLetters` off (Hangul,
 * where spacing is not graded), spaces in `wantUnits` are kept as 'space'
 * parts for display and `gotUnits` should have none.
 */
export function diffUnits(wantUnits: readonly string[], gotUnits: readonly string[], same: (a: string, b: string) => boolean, spacesAreLetters = false): DiffPart[] {
  const spacer = spacesAreLetters ? () => false : isSpace;
  const letters = wantUnits.filter((u) => !spacer(u));
  const steps = alignUnits(letters, gotUnits, same);
  const parts: DiffPart[] = [];
  let w = 0; // index into wantUnits
  const flushSpaces = () => {
    while (w < wantUnits.length && spacer(wantUnits[w])) parts.push({ kind: 'space', want: wantUnits[w++], got: '' });
  };
  for (const s of steps) {
    if (s.want !== undefined) {
      flushSpaces();
      w++;
      if (s.got === undefined) parts.push({ kind: 'missing', want: s.want, got: '' });
      else parts.push({ kind: same(s.want, s.got) ? 'same' : 'wrong', want: s.want, got: s.got });
    } else {
      parts.push({ kind: 'extra', want: '', got: s.got ?? '' });
    }
  }
  flushSpaces();
  return parts;
}

const VOWEL_LOOKALIKES: Record<string, string> = {
  ㅐㅔ: 'ㅐ and ㅔ sound almost the same today, but the spelling differs.',
  ㅒㅖ: 'ㅒ and ㅖ sound almost the same, but the spelling differs.',
  ㅙㅚ: 'ㅙ, ㅚ and ㅞ sound almost the same, but the spelling differs.',
  ㅙㅞ: 'ㅙ, ㅚ and ㅞ sound almost the same, but the spelling differs.',
  ㅚㅞ: 'ㅙ, ㅚ and ㅞ sound almost the same, but the spelling differs.',
};

/** What differs inside one syllable block, in words a beginner can use. */
export function explainSyllable(want: string, got: string): string | null {
  if (!isSyllable(want) || !isSyllable(got) || want === got) return null;
  const [wi, wv, wf = ''] = decompose(want);
  const [gi, gv, gf = ''] = decompose(got);
  const bits: string[] = [];
  if (wi !== gi) bits.push(`first consonant ${wi}, not ${gi}`);
  if (wv !== gv) bits.push(`vowel ${wv}, not ${gv}`);
  if (wf !== gf) bits.push(!gf ? `add the final consonant ${wf}` : !wf ? `no final consonant (not ${gf})` : `final consonant ${wf}, not ${gf}`);
  const lookalike = wv !== gv ? VOWEL_LOOKALIKES[[wv, gv].sort().join('')] : undefined;
  return `${want} (you wrote ${got}): ${bits.join('; ')}.${lookalike ? ` ${lookalike}` : ''}`;
}

const shown = (u: string) => (isSpace(u) ? 'a space' : u);

/**
 * Notes for a diff: what changed in each wrong unit (`explainPair` may say
 * more, such as the letters inside a Hangul block), then missing and extra units.
 */
export function diffNotes(parts: readonly DiffPart[], explainPair: (want: string, got: string) => string | null = () => null, max = 3): string[] {
  const notes: string[] = [];
  for (const p of parts) if (p.kind === 'wrong') notes.push(explainPair(p.want, p.got) ?? `${shown(p.want)}, not ${shown(p.got)}.`);
  const missing = parts.filter((p) => p.kind === 'missing').map((p) => shown(p.want));
  if (missing.length) notes.push(`Missing: ${missing.join(', ')}.`);
  const extra = parts.filter((p) => p.kind === 'extra').map((p) => shown(p.got));
  if (extra.length) notes.push(`Not in the word: ${extra.join(', ')}.`);
  return notes.slice(0, max);
}

/** Wrong units that differ only by accents or case get a plain-words note. */
export function explainLetter(want: string, got: string): string | null {
  const bare = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC');
  if (bare(want) === bare(got)) return `${want}, not ${got}: mind the accent.`;
  if (want.toLowerCase() === got.toLowerCase()) return `${want}, not ${got}: ${want === want.toUpperCase() ? 'a capital' : 'a small'} letter.`;
  return null;
}
