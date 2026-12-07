/**
 * Anki packages (.apkg, .colpkg) into import tables, one per note type.
 *
 * A package is a zip. Inside is the collection, an SQLite database:
 *   collection.anki21b  zstd-compressed, schema 18 (Anki 2.1.50 and later)
 *   collection.anki21   schema 11 (Anki 2.1)
 *   collection.anki2    schema 11 (Anki 2.0; newer exports put a stub here)
 * Notes keep their fields in `flds`, separated by 0x1f. Field names live in
 * `col.models` (schema 11) or the `fields` table (schema 18).
 *
 * Media files sit next to it as "0", "1", "2" ... with an index called
 * "media": a JSON map in older exports, a zstd-compressed protobuf list in
 * newer ones (where the files are zstd-compressed too), as `meta` says.
 *
 * The website unzips the package itself and sends only the collection and
 * the media index, so a deck with hundreds of megabytes of audio never has
 * to be uploaded for the preview; later it sends just the audio the new
 * cards use. This reader accepts a whole package, a small zip of those
 * parts, a compressed collection, or a bare SQLite file.
 */
import Database from 'better-sqlite3';
import { unzipSync } from 'fflate';
import { zstdDecompressSync } from 'node:zlib';
import { fieldToText, imageRefs, soundRefs } from '../../core/importers/html';
import { MAX_IMPORT_ROWS } from '../../core/importers/delimited';
import type { AnkiImport, AnkiNoteTable } from '../../core/importers/table';
import { decodeMediaEntries, decodePackageVersion } from './protobuf';

/** Largest collection we open once decompressed. Text-only collections are rarely over 50 MB. */
export const MAX_COLLECTION_BYTES = 256 * 1024 * 1024;

/** Largest media index we read (a list of file names). */
const MAX_MEDIA_INDEX_BYTES = 32 * 1024 * 1024;

/** Audio and pictures the platform can play, show and store (see MEDIA_TYPES). */
export const AUDIO_EXTENSIONS = /\.(mp3|m4a|mp4|ogg|oga|opus|wav|webm)$/i;
export const IMAGE_EXTENSIONS = /\.(png|jpe?g|webp|gif)$/i;

/** Collection file names, best first. */
export const COLLECTION_NAMES = ['collection.anki21b', 'collection.anki21', 'collection.anki2'] as const;

export class AnkiImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AnkiImportError';
  }
}

export type { AnkiImport, AnkiNoteTable };

const startsWith = (b: Uint8Array, sig: number[]) => sig.every((v, i) => b[i] === v);
const ZIP = [0x50, 0x4b, 0x03, 0x04];
const ZSTD = [0x28, 0xb5, 0x2f, 0xfd];
const SQLITE = [...'SQLite format 3'].map((c) => c.charCodeAt(0)).concat(0);

export interface PackageMedia {
  /** Deck file name -> zip entry name. */
  files: Map<string, string>;
  /** Entries are zstd-compressed (package version 3). */
  compressed: boolean;
}

/** A media file name that is safe to keep as a plain name (no folders, no control characters). */
const safeName = (n: string) => !!n && n.length <= 255 && !/[\\/\x00-\x1f]/.test(n) && n !== '.' && n !== '..';

/** The media index of a package: legacy JSON map, or zstd + protobuf list (version 3). */
export function readMediaIndex(index: Uint8Array, version: number): PackageMedia {
  const files = new Map<string, string>();
  if (version >= 3) {
    const raw = startsWith(index, ZSTD) ? zstdDecompressSync(index, { maxOutputLength: MAX_MEDIA_INDEX_BYTES }) : index;
    decodeMediaEntries(raw).forEach((name, i) => safeName(name) && files.set(name.normalize('NFC'), String(i)));
    return { files, compressed: true };
  }
  const map = JSON.parse(new TextDecoder().decode(index)) as Record<string, unknown>;
  for (const [entry, name] of Object.entries(map)) if (/^\d+$/.test(entry) && typeof name === 'string' && safeName(name)) files.set(name.normalize('NFC'), entry);
  return { files, compressed: false };
}

/** Take the collection (and the media index) out of a package, or return the bytes when they already are a collection. */
export function extractCollection(bytes: Uint8Array): { collection: Uint8Array; hadMedia: boolean; media?: PackageMedia } {
  if (!startsWith(bytes, ZIP)) return { collection: bytes, hadMedia: false };
  const names: string[] = [];
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      filter: (f) => {
        names.push(f.name);
        if (f.name === 'meta') return f.originalSize <= 1024;
        if (f.name === 'media') return f.originalSize <= MAX_MEDIA_INDEX_BYTES;
        return (COLLECTION_NAMES as readonly string[]).includes(f.name) && f.originalSize <= MAX_COLLECTION_BYTES;
      },
    });
  } catch {
    throw new AnkiImportError('This file is not a working Anki package. Export the deck again from Anki and try once more.');
  }
  const name = COLLECTION_NAMES.find((n) => files[n]);
  if (!name) {
    const tooBig = COLLECTION_NAMES.some((n) => names.includes(n));
    throw new AnkiImportError(tooBig ? 'The deck inside this package is too large to import.' : 'This zip file has no Anki deck in it.');
  }
  // Media files are stored as "0", "1", "2" ... next to a "media" index.
  const hadMedia = names.some((n) => /^\d+$/.test(n));
  let media: PackageMedia | undefined;
  if (files.media?.length) {
    let version = name === 'collection.anki21b' ? 3 : name === 'collection.anki21' ? 2 : 1;
    try {
      if (files.meta) version = decodePackageVersion(files.meta) || version;
      media = readMediaIndex(files.media, version);
    } catch {
      media = undefined; // A damaged media list only costs the audio, not the words.
    }
  }
  return { collection: files[name], hadMedia, media };
}

function openCollection(bytes: Uint8Array): Database.Database {
  let raw = bytes;
  if (startsWith(raw, ZSTD)) {
    try {
      raw = zstdDecompressSync(raw, { maxOutputLength: MAX_COLLECTION_BYTES });
    } catch (e) {
      if (e instanceof RangeError) throw new AnkiImportError('The deck inside this package is too large to import.');
      throw new AnkiImportError('Could not unpack this Anki deck. Export it again from Anki and try once more.');
    }
  }
  if (!startsWith(raw, SQLITE)) throw new AnkiImportError('This is not an Anki deck. Choose an .apkg file exported from Anki.');
  // Anki writes its collection in WAL mode (header bytes 18-19 = 2). An
  // in-memory copy has no -wal/-shm files beside it, so SQLite refuses to
  // open it; marking the copy as a rollback-journal file reads it as is.
  if (raw[18] === 2 || raw[19] === 2) {
    raw = Uint8Array.from(raw);
    raw[18] = 1;
    raw[19] = 1;
  }
  try {
    const db = open(Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength));
    return usesAnkiCollation(db) ? withoutAnkiCollation(db) : db;
  } catch {
    throw new AnkiImportError('This Anki deck is damaged and cannot be read.');
  }
}

function open(bytes: Buffer, readonly = true): Database.Database {
  const db = new Database(bytes, { readonly });
  // The file comes from someone else: never run functions its schema might name.
  db.pragma('trusted_schema = OFF');
  return db;
}

const UNICASE = /collate\s+unicase\b/gi;

function usesAnkiCollation(db: Database.Database): boolean {
  return !!db.prepare("select 1 from sqlite_master where sql like '%unicase%' limit 1").get();
}

/**
 * Anki 2.1.28+ declares its name columns `COLLATE unicase`, a collation that
 * only Anki itself defines. SQLite then refuses every index built with it, and
 * `fields` (a WITHOUT ROWID table keyed through such a column) cannot be read
 * at all. We rewrite the declaration to NOCASE in our private in-memory copy
 * and reopen it. Index order no longer matches, which is harmless here: the
 * importer only scans whole tables and never looks a row up by name.
 */
function withoutAnkiCollation(db: Database.Database): Database.Database {
  const rows = db.prepare("select name, sql from sqlite_master where sql like '%unicase%'").all() as { name: string; sql: string }[];
  const bytes = db.serialize();
  db.close();
  const copy = open(bytes, false);
  try {
    copy.unsafeMode(true); // lifts SQLite's defensive mode, which forbids schema edits
    copy.pragma('writable_schema = ON');
    const update = copy.prepare('update sqlite_master set sql = ? where name = ?');
    copy.transaction(() => {
      for (const r of rows) update.run(r.sql.replace(UNICASE, 'COLLATE NOCASE'), r.name);
    })();
    copy.pragma('writable_schema = OFF');
    copy.unsafeMode(false);
    // The open connection keeps the old schema; a fresh one reads the new text.
    return open(copy.serialize());
  } finally {
    copy.close();
  }
}

interface NoteTypeInfo {
  name: string;
  fields: string[];
}

function hasTable(db: Database.Database, name: string): boolean {
  return !!db.prepare("select 1 from sqlite_master where type = 'table' and name = ?").get(name);
}

function readNoteTypes(db: Database.Database): Map<string, NoteTypeInfo> {
  const out = new Map<string, NoteTypeInfo>();
  if (hasTable(db, 'notetypes') && hasTable(db, 'fields')) {
    for (const r of db.prepare('select id, name from notetypes').all() as { id: number | bigint; name: string }[]) out.set(String(r.id), { name: r.name, fields: [] });
    for (const f of db.prepare('select ntid, ord, name from fields order by ntid, ord').all() as { ntid: number | bigint; ord: number; name: string }[]) out.get(String(f.ntid))?.fields.push(f.name);
    return out;
  }
  const row = db.prepare('select models from col limit 1').get() as { models?: string } | undefined;
  const models = JSON.parse(row?.models || '{}') as Record<string, { name?: string; flds?: { name: string; ord: number }[] }>;
  for (const [id, m] of Object.entries(models)) {
    const fields = [...(m.flds ?? [])].sort((a, b) => a.ord - b.ord).map((f) => f.name);
    out.set(id, { name: m.name ?? 'Notes', fields });
  }
  return out;
}

function readDeckName(db: Database.Database): string | undefined {
  const counts = db.prepare('select did, count(*) as n from cards group by did order by n desc').all() as { did: number | bigint; n: number }[];
  const names = new Map<string, string>();
  if (hasTable(db, 'decks')) {
    for (const d of db.prepare('select id, name from decks').all() as { id: number | bigint; name: string }[]) names.set(String(d.id), d.name);
  } else {
    const row = db.prepare('select decks from col limit 1').get() as { decks?: string } | undefined;
    for (const [id, d] of Object.entries(JSON.parse(row?.decks || '{}') as Record<string, { name?: string }>)) if (d.name) names.set(id, d.name);
  }
  for (const c of counts) {
    const full = names.get(String(c.did));
    if (!full) continue;
    // Schema 18 separates sub-decks with 0x1f, schema 11 with "::".
    const last = full
      .split(/\x1f|::/)
      .pop()!
      .trim();
    if (last && last !== 'Default') return last.slice(0, 80);
  }
  return undefined;
}

/** Read every note into one table per note type. `media` links [sound:...] and <img> references to package files. */
export function readAnkiCollection(bytes: Uint8Array, hadMedia = false, media?: PackageMedia): AnkiImport {
  const db = openCollection(bytes);
  try {
    if (!hasTable(db, 'notes')) throw new AnkiImportError('This file has no Anki notes in it.');
    let types: Map<string, NoteTypeInfo>;
    try {
      types = readNoteTypes(db);
    } catch {
      throw new AnkiImportError('This Anki deck is damaged and cannot be read.');
    }
    const byType = new Map<string, { rows: string[][]; sounds: string[][]; pictures: string[][]; count: number }>();
    /** Files referenced by the rows we keep and present in the package: deck file name -> zip entry. */
    const used: Record<string, string> = {};
    const firstFile = (refs: string[], allowed: RegExp): string => {
      const ref = refs.map((n) => n.normalize('NFC')).find((n) => allowed.test(n) && media?.files.has(n));
      if (ref) used[ref] = media!.files.get(ref)!;
      return ref ?? '';
    };
    const notes = db.prepare('select mid, flds, tags from notes order by id').iterate() as IterableIterator<{ mid: number | bigint; flds: string; tags: string }>;
    for (const n of notes) {
      const mid = String(n.mid);
      let bucket = byType.get(mid);
      if (!bucket) byType.set(mid, (bucket = { rows: [], sounds: [], pictures: [], count: 0 }));
      bucket.count++;
      if (bucket.rows.length >= MAX_IMPORT_ROWS) continue;
      const raw = n.flds.split('\x1f');
      bucket.rows.push([...raw.map((f) => fieldToText(f, { html: true })), n.tags.trim()]);
      bucket.sounds.push(media ? raw.map((f) => firstFile(soundRefs(f), AUDIO_EXTENSIONS)) : []);
      bucket.pictures.push(media ? raw.map((f) => firstFile(imageRefs(f), IMAGE_EXTENSIONS)) : []);
    }
    const fileCount = Object.keys(used).length;

    const deckName = readDeckName(db);
    const tables: AnkiNoteTable[] = [];
    for (const [mid, { rows, sounds, pictures, count }] of byType) {
      const info = types.get(mid);
      const width = Math.max(info?.fields.length ?? 0, ...rows.map((r) => r.length - 1));
      const columns = Array.from({ length: width }, (_, i) => info?.fields[i] || `Field ${i + 1}`);
      columns.push('Tags');
      const notesOut = [`${count.toLocaleString('en')} ${count === 1 ? 'note' : 'notes'} of type “${info?.name ?? 'Notes'}”.`];
      if (rows.length < count) notesOut.push(`Only the first ${rows.length.toLocaleString('en')} were read.`);
      const withAudio = sounds.filter((r) => r.some(Boolean)).length;
      const withPictures = pictures.filter((r) => r.some(Boolean)).length;
      const noteCount = (k: number) => `${k.toLocaleString('en')} ${k === 1 ? 'note' : 'notes'}`;
      if (withAudio || withPictures) {
        const what = [withAudio && `${noteCount(withAudio)} with audio`, withPictures && `${noteCount(withPictures)} with a picture`].filter(Boolean).join(' and ');
        notesOut.push(`${what[0].toUpperCase()}${what.slice(1)}: the files come along with the words.`);
      } else if (hadMedia) notesOut.push('The media in this package is not used by these notes, or is not audio or a picture we can show; cards use text-to-speech.');
      /** Same shape as the rows: one entry per field, '' for tags. */
      const shape = (m: string[][]) =>
        m.map((r) => {
          const f = r.slice(0, width);
          while (f.length < width) f.push('');
          return [...f, ''];
        });
      tables.push({
        noteType: info?.name ?? 'Notes',
        count,
        columns,
        // Pad short rows so every row has the same columns, with tags last.
        rows: rows.map((r) => {
          const tags = r[r.length - 1];
          const f = r.slice(0, -1);
          while (f.length < width) f.push('');
          return [...f, tags];
        }),
        ...(withAudio ? { sounds: shape(sounds) } : {}),
        ...(withPictures ? { pictures: shape(pictures) } : {}),
        named: true,
        title: deckName,
        notes: notesOut,
        hints: { [width]: 'topic' },
      });
    }
    tables.sort((a, b) => b.count - a.count);
    if (!tables.length) throw new AnkiImportError('This Anki deck has no notes.');
    return { deckName, tables, hadMedia, ...(fileCount ? { media: { files: used, compressed: media!.compressed } } : {}) };
  } finally {
    db.close();
  }
}

/**
 * A package or a collection, as uploaded. `hadMedia` comes from the website
 * when it unzipped the package itself and saw audio or pictures.
 */
export function readAnkiPackage(bytes: Uint8Array, opts: { hadMedia?: boolean } = {}): AnkiImport {
  const { collection, hadMedia, media } = extractCollection(bytes);
  return readAnkiCollection(collection, hadMedia || !!opts.hadMedia, media);
}
