/**
 * Backups of everything a teacher or learner made: a consistent copy of the
 * database (taken while the app runs) plus the uploaded files.
 *
 *   <backupDir>/vocab-2026-12-06T15-04-05Z.db   one file per backup, newest kept
 *   <backupDir>/media/                           uploaded files (copied once; names never change)
 */
import { copyFile, mkdir, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Logger } from '../logger';
import type { MaintenanceStore } from '../ports';

export const BACKUP_RE = /^vocab-(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}(?:-\d{3})?Z)\.db$/;

export interface BackupInfo {
  file: string;
  name: string;
  bytes: number;
  createdAt: string;
}

/** 2026-12-06T15:04:05.123Z -> 2026-12-06T15-04-05-123Z (safe in file names on every OS). */
export const stampOf = (d: Date) => d.toISOString().replace(/:/g, '-').replace('.', '-');
const dateOf = (stamp: string) => new Date(stamp.replace(/T(\d{2})-(\d{2})-(\d{2})(?:-(\d{3}))?Z$/, (_m, h, mi, s, ms) => `T${h}:${mi}:${s}.${ms ?? '000'}Z`));

async function exists(path: string) {
  return stat(path).then(
    (s) => s,
    () => null
  );
}

/** Copy files from `from` that `to` does not have yet (same name and size means already copied). */
export async function syncMedia(from: string, to: string): Promise<{ copied: number; skipped: number }> {
  const names = await readdir(from).catch(() => [] as string[]);
  await mkdir(to, { recursive: true });
  let copied = 0;
  let skipped = 0;
  for (const name of names) {
    const src = await stat(join(from, name));
    if (!src.isFile()) continue;
    const dst = await exists(join(to, name));
    if (dst && dst.size === src.size) {
      skipped++;
      continue;
    }
    await copyFile(join(from, name), join(to, name));
    copied++;
  }
  return { copied, skipped };
}

export function createBackupService(deps: { maintenance: MaintenanceStore; backupDir: string; mediaDir: string; keep: number; log: Logger; clock?: () => Date }) {
  const { maintenance, backupDir, mediaDir, keep, log, clock = () => new Date() } = deps;

  async function list(): Promise<BackupInfo[]> {
    const names = await readdir(backupDir).catch(() => [] as string[]);
    const out: BackupInfo[] = [];
    for (const name of names) {
      const m = BACKUP_RE.exec(name);
      if (!m) continue;
      const s = await stat(join(backupDir, name));
      out.push({ file: join(backupDir, name), name, bytes: s.size, createdAt: dateOf(m[1]).toISOString() });
    }
    return out.sort((a, b) => b.name.localeCompare(a.name));
  }

  return {
    list,

    /** Take a backup now and keep only the newest `keep` database copies. */
    async create(): Promise<BackupInfo & { media: { copied: number; skipped: number }; removed: string[] }> {
      const createdAt = clock();
      const name = `vocab-${stampOf(createdAt)}.db`;
      const file = join(backupDir, name);
      const { bytes } = await maintenance.backup(file);
      const media = await syncMedia(mediaDir, join(backupDir, 'media'));
      const all = await list();
      const removed: string[] = [];
      for (const old of all.slice(keep)) {
        await rm(old.file, { force: true });
        removed.push(old.name);
      }
      log.info({ file, bytes, media, removed: removed.length }, 'backup written');
      return { file, name, bytes, createdAt: createdAt.toISOString(), media, removed };
    },
  };
}

export type BackupService = ReturnType<typeof createBackupService>;
