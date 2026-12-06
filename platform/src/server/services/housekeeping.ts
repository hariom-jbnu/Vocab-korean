/**
 * Regular upkeep so tables do not grow forever: expired sessions and old
 * rate-limit rows are deleted, and the write-ahead log is folded back into
 * the database file.
 */
import type { Logger } from '../logger';
import type { MaintenanceStore } from '../ports';

/** Rate-limit rows older than this are never read again (the longest window is one hour). */
export const RATE_EVENT_TTL_MS = 24 * 60 * 60 * 1000;

export interface HousekeepingResult {
  sessions: number;
  rateEvents: number;
}

export function createHousekeeping(deps: { maintenance: MaintenanceStore; log: Logger; clock?: () => Date }) {
  const { maintenance, log, clock = () => new Date() } = deps;

  async function run(): Promise<HousekeepingResult> {
    const now = clock();
    const sessions = await maintenance.pruneExpiredSessions(now);
    const rateEvents = await maintenance.pruneRateEvents(new Date(now.getTime() - RATE_EVENT_TTL_MS));
    await maintenance.checkpoint();
    log.debug({ sessions, rateEvents }, 'housekeeping done');
    return { sessions, rateEvents };
  }

  /** Run now and then every `everyMs`. Returns a function that stops the timer. */
  function start(everyMs: number): () => void {
    const safeRun = () => run().catch((err) => log.error({ err }, 'housekeeping failed'));
    void safeRun();
    const timer = setInterval(safeRun, everyMs);
    timer.unref();
    return () => clearInterval(timer);
  }

  return { run, start };
}

export type Housekeeping = ReturnType<typeof createHousekeeping>;
