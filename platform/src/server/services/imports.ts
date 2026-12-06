/**
 * Reading Anki packages for the studio. CSV and TSV files are read in the
 * browser (they are plain text); Anki collections are SQLite databases, so
 * the server opens them. The result is a preview table: nothing is saved
 * until the teacher creates the deck.
 */
import type { User } from '../../core/types';
import { AnkiImportError, readAnkiPackage, type AnkiImport } from '../importers/apkg';
import type { RateLimiter } from '../ports';
import { DeckError } from './decks';

/** Anki previews per account per hour. Each one opens a database, so keep it modest. */
export const IMPORT_LIMIT = { count: 30, windowMs: 60 * 60 * 1000 };

export function createImportService(deps: { limiter: RateLimiter }) {
  return {
    async readAnki(user: User, bytes: Uint8Array, opts: { hadMedia?: boolean } = {}): Promise<AnkiImport> {
      if (user.kind !== 'member') throw new DeckError('Sign in to import decks.', 403);
      if (!bytes.length) throw new DeckError('Choose an Anki file (.apkg) to import.');
      const r = await deps.limiter.hit(`import:user:${user.id}`, IMPORT_LIMIT.count, IMPORT_LIMIT.windowMs);
      if (!r.ok) throw new DeckError(`Too many imports. Try again in ${Math.ceil(r.retryAfterMs / 60000)} minutes.`, 429, r.retryAfterMs);
      try {
        return readAnkiPackage(bytes, opts);
      } catch (e) {
        if (e instanceof AnkiImportError) throw new DeckError(e.message);
        throw e;
      }
    },
  };
}

export type ImportService = ReturnType<typeof createImportService>;
