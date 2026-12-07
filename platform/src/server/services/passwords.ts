/**
 * Which new passwords to refuse, following NIST SP 800-63B (rev. 4) and
 * OWASP ASVS 5: a minimum length, no composition rules ("one capital, one
 * digit"), and a check of the whole password against passwords attackers try
 * first: common ones from breaches, simple runs and repeats, and words from
 * the context (the username, the name, the site). Each refusal says why.
 *
 * Only new passwords are checked (sign-up, change). Signing in never is.
 */
import { COMMON_PASSWORDS } from './commonPasswords';

export const PASSWORD_MIN = 8;
/** NIST asks for at least 64; long passphrases are welcome. */
export const PASSWORD_MAX = 200;

const COMMON = new Set(COMMON_PASSWORDS);
/** Words about this site that people build passwords from. */
const SITE_WORDS = ['vocab', 'vocabulary', 'vocabplatform', 'korean', 'hangul'];
/** Words every password guesser tries with digits around them (password1!, qwerty2024). */
const GUESSED_WORDS = ['password', 'passwrd', 'passw', 'qwerty', 'qwertyuiop', 'asdfgh', 'asdfghjkl', 'letmein', 'welcome', 'admin', 'login', 'iloveyou'];

/** True for one character repeated, or a run up or down the alphabet or digits (abcdefgh, 98765432). */
function isRunOrRepeat(p: string): boolean {
  if (new Set(p).size === 1) return true;
  const step = p.charCodeAt(1) - p.charCodeAt(0);
  if (Math.abs(step) !== 1) return false;
  for (let i = 2; i < p.length; i++) if (p.charCodeAt(i) - p.charCodeAt(i - 1) !== step) return false;
  return true;
}

/** Look-alike digits and signs inside a word, read as the letters they stand for (p@ssw0rd, pa55word). */
const LEET: Record<string, string> = { '@': 'a', '4': 'a', '3': 'e', '1': 'i', '0': 'o', $: 's', '5': 's', '7': 't' };
const unleet = (s: string) => s.replace(/(?<=[\p{L}@4310$57])[@4310$57](?=[\p{L}@4310$57])/gu, (c) => LEET[c]);

/** Letters only, lower case: "Mina Park" and "mina_park" both become "minapark", "P@ssword99!" becomes "password". */
const squash = (s: string) => unleet(s.toLowerCase()).replace(/[^\p{L}]/gu, '');

export interface PasswordContext {
  username?: string;
  displayName?: string;
}

/** Why this new password is refused, or null if it is fine. */
export function passwordProblem(password: string, context: PasswordContext = {}): string | null {
  if (password.length < PASSWORD_MIN) return `Passwords need at least ${PASSWORD_MIN} characters. A few words in a row make a strong one that is easy to remember.`;
  if (password.length > PASSWORD_MAX) return `Passwords can be at most ${PASSWORD_MAX} characters.`;
  const lower = password.toLowerCase();
  if (COMMON.has(lower)) return 'That is one of the most common passwords, so it is guessed first. Choose another (a few words in a row work well).';
  if (isRunOrRepeat(lower)) return 'That password is too easy to guess (one character repeated, or a run like 12345678). Choose another.';

  // The letters of the password, if they are only the username, the name, the site or a guessed word (demo1234, Vocab2024!, Password1!).
  const letters = squash(password);
  const is = (words: string[]) => words.some((w) => w.length >= 3 && (letters === w || letters === [...w].reverse().join('')));
  if (letters.length >= 3) {
    if (is([context.username, context.displayName].filter((w): w is string => !!w).map(squash))) return 'Do not build your password from your username or name. Choose another.';
    if (is(SITE_WORDS)) return 'Do not build your password from the name of this site. Choose another.';
    if (is(GUESSED_WORDS)) return 'That password is too easy to guess: it is a word every guesser tries, with a few digits or signs. Choose another.';
  }
  return null;
}
