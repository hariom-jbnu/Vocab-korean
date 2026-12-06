/**
 * Reading Anki packages for the studio. CSV and TSV files are read in the
 * browser (they are plain text); Anki collections are SQLite databases, so
 * the server opens them. The result is a preview table: nothing is saved
 * until the teacher creates the deck.
 *
 * Audio comes afterwards, in batches: the browser sends only the files the
 * new cards use, as a small zip named by the deck's own file names, and
 * gets media ids back to put on the cards.
 */
import { unzipSync } from 'fflate';
import { zstdDecompressSync } from 'node:zlib';
import type { User } from '../../core/types';
import { AnkiImportError, AUDIO_EXTENSIONS, readAnkiPackage, type AnkiImport } from '../importers/apkg';
import { MediaRejectedError, type MediaStore, type RateLimiter } from '../ports';
import { DeckError } from './decks';

/** Anki previews per account per hour. Each one opens a database, so keep it modest. */
export const IMPORT_LIMIT = { count: 30, windowMs: 60 * 60 * 1000 };
/** Audio batches per account per hour (a 2,000-word deck takes a handful). */
export const AUDIO_BATCH_LIMIT = { count: 120, windowMs: 60 * 60 * 1000 };
/** Files in one batch, and the largest single audio file once unpacked. */
export const AUDIO_BATCH_FILES = 1000;
export const MAX_AUDIO_BYTES = 5_000_000;
/** Unpacked bytes in one batch, so a small upload cannot expand without limit. */
const MAX_BATCH_UNPACKED = 160 * 1024 * 1024;

/** What a file is, from its first bytes; the name's extension is not trusted. */
export function sniffAudio(b: Uint8Array): string | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  if (b.length < 12) return null;
  if (ascii(0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return 'audio/mpeg';
  if (ascii(0, 4) === 'OggS') return 'audio/ogg';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE') return 'audio/wav';
  if (ascii(4, 8) === 'ftyp') return 'audio/mp4';
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'audio/webm';
  return null;
}

const ZSTD = [0x28, 0xb5, 0x2f, 0xfd];
const isZstd = (b: Uint8Array) => ZSTD.every((v, i) => b[i] === v);

export interface AudioBatchResult {
  /** Deck file name -> media id. */
  stored: Record<string, string>;
  skipped: { name: string; reason: string }[];
  usage: { bytes: number; quotaBytes: number };
}

export function createImportService(deps: { limiter: RateLimiter; media: MediaStore; quotaBytes: number }) {
  const { limiter, media, quotaBytes } = deps;

  const mb = (n: number) => `${Math.round(n / 1024 / 1024)} MB`;

  /** Refuse an upload that would take an account over its media quota. */
  async function assertQuota(user: User, incoming: number) {
    const { bytes } = await media.usage(user.id);
    if (bytes + incoming > quotaBytes) throw new DeckError(`Your uploads would pass the ${mb(quotaBytes)} limit for this account (${mb(bytes)} used).`, 413);
  }

  return {
    assertQuota,

    async readAnki(user: User, bytes: Uint8Array, opts: { hadMedia?: boolean } = {}): Promise<AnkiImport> {
      if (user.kind !== 'member') throw new DeckError('Sign in to import decks.', 403);
      if (!bytes.length) throw new DeckError('Choose an Anki file (.apkg) to import.');
      const r = await limiter.hit(`import:user:${user.id}`, IMPORT_LIMIT.count, IMPORT_LIMIT.windowMs);
      if (!r.ok) throw new DeckError(`Too many imports. Try again in ${Math.ceil(r.retryAfterMs / 60000)} minutes.`, 429, r.retryAfterMs);
      try {
        return readAnkiPackage(bytes, opts);
      } catch (e) {
        if (e instanceof AnkiImportError) throw new DeckError(e.message);
        throw e;
      }
    },

    /** Store a zip of audio files (named as in the deck, maybe zstd-compressed as in new Anki packages). */
    async storeAudio(user: User, zip: Uint8Array): Promise<AudioBatchResult> {
      if (user.kind !== 'member') throw new DeckError('Sign in to import decks.', 403);
      const r = await limiter.hit(`import-audio:user:${user.id}`, AUDIO_BATCH_LIMIT.count, AUDIO_BATCH_LIMIT.windowMs);
      if (!r.ok) throw new DeckError(`Too many audio uploads. Try again in ${Math.ceil(r.retryAfterMs / 60000)} minutes.`, 429, r.retryAfterMs);

      const skipped: AudioBatchResult['skipped'] = [];
      let files: Record<string, Uint8Array>;
      let entries = 0;
      let unpacked = 0;
      try {
        files = unzipSync(zip, {
          filter: (f) => {
            if (++entries > AUDIO_BATCH_FILES) throw new DeckError(`Send at most ${AUDIO_BATCH_FILES} files at a time.`);
            unpacked += f.originalSize;
            if (unpacked > MAX_BATCH_UNPACKED) throw new DeckError('This batch of audio is too large. Send fewer files at a time.', 413);
            if (f.originalSize > MAX_AUDIO_BYTES + 1024) {
              skipped.push({ name: f.name, reason: 'larger than 5 MB' });
              return false;
            }
            return true;
          },
        });
      } catch (e) {
        if (e instanceof DeckError) throw e;
        throw new DeckError('The audio could not be read. Choose the Anki file again and retry.');
      }

      const ready: { name: string; bytes: Uint8Array; mime: string }[] = [];
      for (const [name, packed] of Object.entries(files)) {
        if (!AUDIO_EXTENSIONS.test(name) || /[\\/]/.test(name)) {
          skipped.push({ name, reason: 'not an audio file' });
          continue;
        }
        let bytes = packed;
        if (isZstd(bytes)) {
          try {
            bytes = zstdDecompressSync(bytes, { maxOutputLength: MAX_AUDIO_BYTES });
          } catch {
            skipped.push({ name, reason: 'larger than 5 MB or damaged' });
            continue;
          }
        }
        const mime = sniffAudio(bytes);
        if (!mime) {
          skipped.push({ name, reason: 'not a known audio format' });
          continue;
        }
        ready.push({ name, bytes, mime });
      }

      await assertQuota(
        user,
        ready.reduce((n, f) => n + f.bytes.byteLength, 0),
      );
      const stored: Record<string, string> = {};
      for (const f of ready) {
        try {
          stored[f.name] = (await media.put({ bytes: f.bytes, mime: f.mime, ownerId: user.id })).id;
        } catch (e) {
          if (!(e instanceof MediaRejectedError)) throw e;
          skipped.push({ name: f.name, reason: e.message });
        }
      }
      return { stored, skipped, usage: { bytes: (await media.usage(user.id)).bytes, quotaBytes } };
    },
  };
}

export type ImportService = ReturnType<typeof createImportService>;
