/**
 * Automatic Revised Romanization for Korean, with the sound changes the
 * official rules apply (백마 -> baengma). Loaded only when a teacher asks for
 * it, so learners never download it.
 *
 * Checked against the 2,000 hand-written readings of the Korean library:
 * 96 % agree. The rest are mostly -하다 verbs (sijakada vs. sijakhada, both
 * seen in practice) and a few real slips around added ㄴ sounds (월요일 comes
 * out as wollyoil), so teachers should glance over the result.
 */
import { romanize } from 'es-hangul';
import { CARD_LIMITS } from '../importers/table';

const HANGUL = /[가-힣]/;

/** The romanization of a Korean term, or undefined when it has no Hangul or would not fit a card. */
export function romanizeKorean(term: string): string | undefined {
  if (!HANGUL.test(term)) return undefined;
  const r = romanize(term.normalize('NFC')).trim();
  return r && r.length <= CARD_LIMITS.reading ? r : undefined;
}
