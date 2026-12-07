/**
 * Prometheus metrics (prom-client), so an operator can see the site is up,
 * fast and healthy, and be alerted when it is not, without reading logs.
 *
 * - Requests: rate, errors and duration by route pattern (the RED method).
 *   The route label is the pattern (`/api/decks/code/:code`), never the raw
 *   path, so codes and ids cannot multiply the series.
 * - What learners do: answers by skill, sign-ins and other account events.
 * - State, read when scraped: accounts, sessions, decks, words, open reports,
 *   database and upload sizes, and when the last backup and housekeeping ran.
 * - The Node process: memory, CPU, event-loop delay (prom-client defaults).
 *
 * Names follow Prometheus conventions: base units (seconds, bytes), `_total`
 * on counters, `_info` for build information, one `vocab_` prefix.
 * Served at GET /metrics only when METRICS_TOKEN is set, to callers sending
 * `Authorization: Bearer <token>`.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import type { MiddlewareHandler } from 'hono';
import { routePath } from 'hono/route';
import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from 'prom-client';
import { SKILL_MODES } from '../core/types';
import type { SiteStats } from './ports';

export const AUTH_EVENTS = ['sign_up', 'sign_in', 'sign_in_failed', 'google_sign_in', 'guest_started', 'password_changed', 'password_reset', 'account_deleted'] as const;
export type AuthEvent = (typeof AUTH_EVENTS)[number];

/** What the state gauges read on each scrape. */
export interface StatsSource {
  site(): Promise<SiteStats>;
  /** When the newest database backup was made, if any. */
  lastBackupAt(): Promise<Date | null>;
  /** When housekeeping last finished, if it ran in this process. */
  lastHousekeepingAt(): Date | null;
}

/** Request durations: most API calls take a few milliseconds; imports take seconds. */
const BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];
const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
/** Scrapes closer together than this reuse the same numbers (the counts cost a few queries). */
const STATS_TTL_MS = 5_000;

export interface MetricsOptions {
  version: string;
  /** Node process metrics (memory, CPU, event loop). Off in tests: they keep timers running. */
  processMetrics?: boolean;
  stats?: StatsSource;
  clock?: () => number;
}

export function createMetrics({ version, processMetrics = false, stats, clock = Date.now }: MetricsOptions) {
  const registry = new Registry();
  const registers = [registry];
  if (processMetrics) collectDefaultMetrics({ register: registry });

  const requestDuration = new Histogram({
    name: 'http_request_duration_seconds',
    help: 'Time to answer an HTTP request, by method, route pattern and status.',
    labelNames: ['method', 'route', 'status'] as const,
    buckets: BUCKETS,
    registers,
  });
  const requests = new Counter({ name: 'http_requests_total', help: 'HTTP requests answered, by method, route pattern and status.', labelNames: ['method', 'route', 'status'] as const, registers });
  const answers = new Counter({ name: 'vocab_answers_total', help: 'Answers recorded, by skill (repeats of the same queued answer count once).', labelNames: ['skill'] as const, registers });
  const auth = new Counter({
    name: 'vocab_auth_events_total',
    help: 'Account events: sign-ups, sign-ins, failed sign-ins, password changes and resets, deletions.',
    labelNames: ['event'] as const,
    registers,
  });
  // Every series exists from the start, so rate() and increase() see the first event.
  for (const skill of SKILL_MODES) answers.inc({ skill }, 0);
  for (const event of AUTH_EVENTS) auth.inc({ event }, 0);
  new Gauge({ name: 'vocab_build_info', help: 'The running version (always 1).', labelNames: ['version', 'node'] as const, registers }).set({ version, node: process.version }, 1);

  if (stats) {
    let cached: { at: number; value: Promise<SiteStats & { backupAt: Date | null }> } | null = null;
    const read = () => {
      const now = clock();
      if (!cached || now - cached.at > STATS_TTL_MS) {
        const value = Promise.all([stats.site(), stats.lastBackupAt()]).then(([site, backupAt]) => ({ ...site, backupAt }));
        cached = { at: now, value };
        // A failed read is not kept: the next scrape tries again.
        value.catch(() => (cached = null));
      }
      return cached.value;
    };
    const gauge = (name: string, help: string, pick: (s: Awaited<ReturnType<typeof read>>) => number) =>
      new Gauge({
        name,
        help,
        registers,
        async collect() {
          this.set(pick(await read()));
        },
      });
    new Gauge({
      name: 'vocab_accounts',
      help: 'Accounts, by kind (guest or member).',
      labelNames: ['kind'] as const,
      registers,
      async collect() {
        const s = await read();
        this.set({ kind: 'guest' }, s.guests);
        this.set({ kind: 'member' }, s.members);
      },
    });
    gauge('vocab_sessions', 'Signed-in sessions that have not expired.', (s) => s.sessions);
    gauge('vocab_decks', 'Decks, all creators.', (s) => s.decks);
    gauge('vocab_cards', 'Words (cards) in all decks.', (s) => s.cards);
    gauge('vocab_open_reports', 'Reports waiting for an admin.', (s) => s.openReports);
    gauge('vocab_database_bytes', 'Size of the SQLite database file (without its write-ahead log).', (s) => s.databaseBytes);
    gauge('vocab_media_bytes', 'Bytes of uploaded audio and pictures.', (s) => s.mediaBytes);
    gauge('vocab_backup_last_success_timestamp_seconds', 'When the newest database backup was made (Unix time; 0 if there is none).', (s) => (s.backupAt ? s.backupAt.getTime() / 1000 : 0));
    new Gauge({
      name: 'vocab_housekeeping_last_success_timestamp_seconds',
      help: 'When housekeeping last finished in this process (Unix time; 0 if it has not run).',
      registers,
      collect() {
        const at = stats.lastHousekeepingAt();
        this.set(at ? at.getTime() / 1000 : 0);
      },
    });
  }

  /** Times every request. Mount it before the routes. */
  const middleware: MiddlewareHandler = async (ctx, next) => {
    const end = requestDuration.startTimer();
    try {
      await next();
    } finally {
      const method = METHODS.has(ctx.req.method) ? ctx.req.method : 'OTHER';
      const labels = { method, route: routePath(ctx) || 'unmatched', status: String(ctx.res.status) };
      end(labels);
      requests.inc(labels);
    }
  };

  return {
    registry,
    middleware,
    answer: (skill: string) => answers.inc({ skill }),
    authEvent: (event: AuthEvent) => auth.inc({ event }),
    render: () => registry.metrics(),
    contentType: registry.contentType,
  };
}

export type Metrics = ReturnType<typeof createMetrics>;

/** Compare a presented token with the configured one in constant time (hashes first, so lengths do not leak). */
export function tokenMatches(given: string | undefined, expected: string): boolean {
  if (!given) return false;
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}
