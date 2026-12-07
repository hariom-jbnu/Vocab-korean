/**
 * Regular upkeep so tables do not grow forever: expired sessions, old
 * rate-limit rows and spent password reset links are deleted, uploads nothing uses any more are removed
 * after a day, and the write-ahead log is folded back into the database file.
 */
import type { Logger } from '../logger';
import type { MaintenanceStore, MediaStore } from '../ports';

/** Rate-limit rows older than this are never read again (the longest window is one hour). */
export const RATE_EVENT_TTL_MS = 24 * 60 * 60 * 1000;
/**
 * Uploads no card, deck or page uses are removed once this old: long enough
 * for any upload-then-save flow, short enough that a cancelled import does
 * not hold an account's media quota for long. Backups keep their own copies.
 */
export const ORPHAN_MEDIA_TTL_MS = 24 * 60 * 60 * 1000;
/** Used or expired password reset links are kept this long, so the account's data download can show them. */
export const RESET_LINK_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface HousekeepingResult {
  sessions: number;
  rateEvents: number;
  resetLinks: number;
  media: number;
}

export function createHousekeeping(deps: { maintenance: MaintenanceStore; media: MediaStore; log: Logger; clock?: () => Date }) {
  const { maintenance, media, log, clock = () => new Date() } = deps;
  let lastSuccessAt: Date | null = null;

  async function run(): Promise<HousekeepingResult> {
    const now = clock();
    const sessions = await maintenance.pruneExpiredSessions(now);
    const rateEvents = await maintenance.pruneRateEvents(new Date(now.getTime() - RATE_EVENT_TTL_MS));
    const resetLinks = await maintenance.pruneResetLinks(new Date(now.getTime() - RESET_LINK_TTL_MS));
    const orphans = await maintenance.orphanMedia(new Date(now.getTime() - ORPHAN_MEDIA_TTL_MS));
    for (const id of orphans) await media.remove(id);
    if (orphans.length) log.info({ files: orphans.length }, 'removed uploads nothing uses');
    await maintenance.checkpoint();
    log.debug({ sessions, rateEvents, resetLinks, media: orphans.length }, 'housekeeping done');
    lastSuccessAt = clock();
    return { sessions, rateEvents, resetLinks, media: orphans.length };
  }

  /** Run now and then every `everyMs`. Returns a function that stops the timer. */
  function start(everyMs: number): () => void {
    const safeRun = () => run().catch((err) => log.error({ err }, 'housekeeping failed'));
    void safeRun();
    const timer = setInterval(safeRun, everyMs);
    timer.unref();
    return () => clearInterval(timer);
  }

  return { run, start, lastSuccessAt: () => lastSuccessAt };
}

export type Housekeeping = ReturnType<typeof createHousekeeping>;
