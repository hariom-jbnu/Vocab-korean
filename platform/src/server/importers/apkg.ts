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
 * The website unzips the package itself and sends only the collection, so a
 * deck with hundreds of megabytes of audio never has to be uploaded. This
 * reader accepts either: a whole package, a compressed collection, or a bare
 * SQLite file.
 */
import Database from 'better-sqlite3';
import { unzipSync } from 'fflate';
import { zstdDecompressSync } from 'node:zlib';
import { fieldToText } from '../../core/importers/html';
import { MAX_IMPORT_ROWS } from '../../core/importers/delimited';
import type { AnkiImport, AnkiNoteTable } from '../../core/importers/table';

/** Largest collection we open once decompressed. Text-only collections are rarely over 50 MB. */
export const MAX_COLLECTION_BYTES = 256 * 1024 * 1024;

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

/** Take the collection out of a package, or return the bytes when they already are one. */
export function extractCollection(bytes: Uint8Array): { collection: Uint8Array; hadMedia: boolean } {
  if (!startsWith(bytes, ZIP)) return { collection: bytes, hadMedia: false };
  const names: string[] = [];
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      filter: (f) => {
        names.push(f.name);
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
  return { collection: files[name], hadMedia };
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
  try {
    const db = new Database(Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength), { readonly: true });
    // The file comes from someone else: never run functions its schema might name.
    db.pragma('trusted_schema = OFF');
    return db;
  } catch {
    throw new AnkiImportError('This Anki deck is damaged and cannot be read.');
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

/** Read every note into one table per note type. */
export function readAnkiCollection(bytes: Uint8Array, hadMedia = false): AnkiImport {
  const db = openCollection(bytes);
  try {
    if (!hasTable(db, 'notes')) throw new AnkiImportError('This file has no Anki notes in it.');
    let types: Map<string, NoteTypeInfo>;
    try {
      types = readNoteTypes(db);
    } catch {
      throw new AnkiImportError('This Anki deck is damaged and cannot be read.');
    }
    const byType = new Map<string, { rows: string[][]; count: number }>();
    const notes = db.prepare('select mid, flds, tags from notes order by id').iterate() as IterableIterator<{ mid: number | bigint; flds: string; tags: string }>;
    for (const n of notes) {
      const mid = String(n.mid);
      let bucket = byType.get(mid);
      if (!bucket) byType.set(mid, (bucket = { rows: [], count: 0 }));
      bucket.count++;
      if (bucket.rows.length >= MAX_IMPORT_ROWS) continue;
      const fields = n.flds.split('\x1f').map((f) => fieldToText(f, { html: true }));
      bucket.rows.push([...fields, n.tags.trim()]);
    }

    const deckName = readDeckName(db);
    const tables: AnkiNoteTable[] = [];
    for (const [mid, { rows, count }] of byType) {
      const info = types.get(mid);
      const width = Math.max(info?.fields.length ?? 0, ...rows.map((r) => r.length - 1));
      const columns = Array.from({ length: width }, (_, i) => info?.fields[i] || `Field ${i + 1}`);
      columns.push('Tags');
      const notesOut = [`${count.toLocaleString('en')} ${count === 1 ? 'note' : 'notes'} of type “${info?.name ?? 'Notes'}”.`];
      if (rows.length < count) notesOut.push(`Only the first ${rows.length.toLocaleString('en')} were read.`);
      if (hadMedia) notesOut.push('Audio and pictures in the package are not imported; cards use text-to-speech instead.');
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
        named: true,
        title: deckName,
        notes: notesOut,
        hints: { [width]: 'topic' },
      });
    }
    tables.sort((a, b) => b.count - a.count);
    if (!tables.length) throw new AnkiImportError('This Anki deck has no notes.');
    return { deckName, tables, hadMedia };
  } finally {
    db.close();
  }
}

/**
 * A package or a collection, as uploaded. `hadMedia` comes from the website
 * when it unzipped the package itself and saw audio or pictures.
 */
export function readAnkiPackage(bytes: Uint8Array, opts: { hadMedia?: boolean } = {}): AnkiImport {
  const { collection, hadMedia } = extractCollection(bytes);
  return readAnkiCollection(collection, hadMedia || !!opts.hadMedia);
}
