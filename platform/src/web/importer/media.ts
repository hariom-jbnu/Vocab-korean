/**
 * Audio and pictures from an Anki package, sent after the teacher confirms the import:
 * only the files the new cards use, in batches the server stores and
 * answers with media ids for. Files stay exactly as packed (new Anki
 * packages zstd-compress them; the server unpacks).
 */
import { api } from '../api';
import type { AnkiImport } from '../../core/importers/table';

/** Keep each request well under the server's 32 MB limit and 1,000 files. */
const BATCH_BYTES = 20 * 1024 * 1024;
const BATCH_FILES = 400;

export interface MediaUploadResult {
  /** Deck file name -> media id. */
  ids: Map<string, string>;
  skipped: { name: string; reason: string }[];
}

export async function uploadPackageMedia(file: File, media: NonNullable<AnkiImport['media']>, names: readonly string[], onProgress: (done: number, total: number) => void): Promise<MediaUploadResult> {
  const { unzipSync, zipSync } = await import('fflate');
  const nameOf = new Map<string, string>();
  for (const n of names) if (media.files[n]) nameOf.set(media.files[n], n);
  const packed = unzipSync(new Uint8Array(await file.arrayBuffer()), { filter: (f) => nameOf.has(f.name) });

  const ids = new Map<string, string>();
  const skipped: MediaUploadResult['skipped'] = names.filter((n) => !media.files[n] || !packed[media.files[n]]).map((name) => ({ name, reason: 'missing from the package' }));
  const ready = names.filter((n) => media.files[n] && packed[media.files[n]]);
  let done = 0;
  onProgress(0, ready.length);
  for (let i = 0; i < ready.length; ) {
    const batch: Record<string, Uint8Array> = {};
    let bytes = 0;
    while (i < ready.length && Object.keys(batch).length < BATCH_FILES) {
      const data = packed[media.files[ready[i]]];
      if (Object.keys(batch).length && bytes + data.length > BATCH_BYTES) break;
      batch[ready[i]] = data;
      bytes += data.length;
      i++;
    }
    const r = await api.importMedia(zipSync(batch, { level: 0 }));
    for (const [name, id] of Object.entries(r.stored)) ids.set(name, id);
    skipped.push(...r.skipped);
    done += Object.keys(batch).length;
    onProgress(done, ready.length);
  }
  return { ids, skipped };
}
