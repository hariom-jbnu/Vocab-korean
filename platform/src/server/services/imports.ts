/**
 * Reading Anki packages for the studio. CSV and TSV files are read in the
 * browser (they are plain text); Anki collections are SQLite databases, so
 * the server opens them. The result is a preview table: nothing is saved
 * until the teacher creates the deck.
 *
 * Audio and pictures come afterwards, in batches: the browser sends only
 * the files the new cards use, as a small zip named by the deck's own file
 * names, and gets media ids back to put on the cards.
 */
import { unzipSync } from 'fflate';
import { zstdDecompressSync } from 'node:zlib';
import type { User } from '../../core/types';
import { AnkiImportError, AUDIO_EXTENSIONS, IMAGE_EXTENSIONS, readAnkiPackage, type AnkiImport } from '../importers/apkg';
import { kindOf, sniffMedia } from '../media/files';
import { MediaRejectedError, type MediaStore, type RateLimiter } from '../ports';
import { DeckError } from './decks';

/** Anki previews per account per hour. Each one opens a database, so keep it modest. */
export const IMPORT_LIMIT = { count: 30, windowMs: 60 * 60 * 1000 };
/** Media batches per account per hour (a 2,000-word deck takes a handful). */
export const MEDIA_BATCH_LIMIT = { count: 120, windowMs: 60 * 60 * 1000 };
/** Files in one batch, and the largest single file of each kind once unpacked. */
export const MEDIA_BATCH_FILES = 1000;
export const MAX_FILE_BYTES = { audio: 5_000_000, image: 2_000_000 } as const;
/** Unpacked bytes in one batch, so a small upload cannot expand without limit. */
const MAX_BATCH_UNPACKED = 160 * 1024 * 1024;

const ZSTD = [0x28, 0xb5, 0x2f, 0xfd];
const isZstd = (b: Uint8Array) => ZSTD.every((v, i) => b[i] === v);

/** What the deck's file name promises; the bytes must agree. */
function kindByName(name: string): 'audio' | 'image' | null {
  if (AUDIO_EXTENSIONS.test(name)) return 'audio';
  if (IMAGE_EXTENSIONS.test(name)) return 'image';
  return null;
}

const fileMb = (n: number) => `${n / 1_000_000} MB`;

export interface MediaBatchResult {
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

    /** Store a zip of audio files and pictures (named as in the deck, maybe zstd-compressed as in new Anki packages). */
    async storeMedia(user: User, zip: Uint8Array): Promise<MediaBatchResult> {
      if (user.kind !== 'member') throw new DeckError('Sign in to import decks.', 403);
      const r = await limiter.hit(`import-media:user:${user.id}`, MEDIA_BATCH_LIMIT.count, MEDIA_BATCH_LIMIT.windowMs);
      if (!r.ok) throw new DeckError(`Too many uploads. Try again in ${Math.ceil(r.retryAfterMs / 60000)} minutes.`, 429, r.retryAfterMs);

      const skipped: MediaBatchResult['skipped'] = [];
      let files: Record<string, Uint8Array>;
      let entries = 0;
      let unpacked = 0;
      try {
        files = unzipSync(zip, {
          filter: (f) => {
            if (++entries > MEDIA_BATCH_FILES) throw new DeckError(`Send at most ${MEDIA_BATCH_FILES} files at a time.`);
            unpacked += f.originalSize;
            if (unpacked > MAX_BATCH_UNPACKED) throw new DeckError('This batch is too large. Send fewer files at a time.', 413);
            const kind = kindByName(f.name);
            if (kind && f.originalSize > MAX_FILE_BYTES[kind] + 1024) {
              skipped.push({ name: f.name, reason: `larger than ${fileMb(MAX_FILE_BYTES[kind])}` });
              return false;
            }
            return true;
          },
        });
      } catch (e) {
        if (e instanceof DeckError) throw e;
        throw new DeckError('The files could not be read. Choose the Anki file again and retry.');
      }

      const ready: { name: string; bytes: Uint8Array; mime: string }[] = [];
      for (const [name, packed] of Object.entries(files)) {
        const kind = kindByName(name);
        if (!kind || /[\\/]/.test(name)) {
          skipped.push({ name, reason: 'not audio or a picture' });
          continue;
        }
        let bytes = packed;
        if (isZstd(bytes)) {
          try {
            bytes = zstdDecompressSync(bytes, { maxOutputLength: MAX_FILE_BYTES[kind] });
          } catch {
            skipped.push({ name, reason: `larger than ${fileMb(MAX_FILE_BYTES[kind])} or damaged` });
            continue;
          }
        }
        const mime = sniffMedia(bytes);
        if (!mime || kindOf(mime) !== kind) {
          skipped.push({ name, reason: kind === 'audio' ? 'not a known audio format' : 'not a PNG, JPEG, WebP or GIF picture' });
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
