/**
 * Turn a chosen file into import tables, in the browser where possible.
 *
 * Text files (CSV, TSV, TXT) are read here. Anki packages are zips that can
 * be hundreds of megabytes of audio, so we unzip here and send only the
 * collection (usually well under a megabyte) to the server, which opens it.
 * The parsers load on demand, so the rest of the site stays small.
 */
import { api } from '../api';
import type { AnkiImport, ImportTable } from '../../core/importers/table';

export interface ImportSource {
  fileName: string;
  kind: 'text' | 'anki';
  /** Anki packages give one table per note type; text files give one. */
  tables: (ImportTable & { noteType?: string; count?: number })[];
  /** Deck title suggestion. */
  title?: string;
  /** Anki: the package (kept to take audio out of it later) and where its audio files are. */
  anki?: { file: File; media?: NonNullable<AnkiImport['media']> };
}

/** Text files over this size are almost certainly not word lists. */
const MAX_TEXT_BYTES = 20 * 1024 * 1024;
/** Anki packages: the browser has to hold the whole zip in memory to unzip it. */
const MAX_ANKI_BYTES = 1024 * 1024 * 1024;

export const ACCEPT = '.csv,.tsv,.txt,.apkg,.colpkg,text/csv,text/tab-separated-values,text/plain';

const COLLECTIONS = ['collection.anki21b', 'collection.anki21', 'collection.anki2'];

/**
 * Decode text the way spreadsheets save it: UTF-8 (with or without a BOM),
 * UTF-16 from Excel's "Unicode text", or the older Korean (EUC-KR) and
 * Western (Windows-1252) code pages.
 */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    const korean = new TextDecoder('euc-kr').decode(bytes);
    if (/\p{Script=Hangul}/u.test(korean)) return korean;
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

async function readAnki(file: File): Promise<ImportSource> {
  if (file.size > MAX_ANKI_BYTES) throw new Error('This Anki file is over 1 GB. Export the deck without media (untick "Include media" in Anki) and try again.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const { unzipSync, zipSync } = await import('fflate');
  let kit: Record<string, Uint8Array> = {};
  let hadMedia = false;
  try {
    // Only the collection and the two small files that describe the media; never the audio itself.
    const files = unzipSync(bytes, {
      filter: (f) => {
        if (/^\d+$/.test(f.name)) hadMedia = true;
        return COLLECTIONS.includes(f.name) || f.name === 'meta' || f.name === 'media';
      },
    });
    const name = COLLECTIONS.find((n) => files[n]);
    if (name) kit = { [name]: files[name], ...(files.meta ? { meta: files.meta } : {}), ...(files.media ? { media: files.media } : {}) };
  } catch {
    throw new Error('This file is not a working Anki package. Export the deck again from Anki and try once more.');
  }
  if (!Object.keys(kit).length) throw new Error('This file has no Anki deck in it.');
  // Stored, not compressed again: the collection is usually compressed already.
  const result = await api.importAnki(zipSync(kit, { level: 0 }), hadMedia);
  return { fileName: file.name, kind: 'anki', tables: result.tables, title: result.deckName, anki: { file, media: result.media } };
}

export async function readImportFile(file: File): Promise<ImportSource> {
  if (/\.(apkg|colpkg)$/i.test(file.name)) return readAnki(file);
  if (/\.(xlsx|xls|ods|numbers)$/i.test(file.name)) throw new Error('Save the spreadsheet as CSV first (File → Save as / Download → CSV), then choose that file.');
  if (file.size > MAX_TEXT_BYTES) throw new Error('This file is larger than 20 MB. Split it into smaller files.');
  const text = decodeText(new Uint8Array(await file.arrayBuffer()));
  const { parseDelimited } = await import('../../core/importers/delimited');
  const table = parseDelimited(text, { fileName: file.name });
  return { fileName: file.name, kind: 'text', tables: [table], title: table.title };
}
