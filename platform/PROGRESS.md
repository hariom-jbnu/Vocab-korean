# Progress

Each cycle: audit, research (see `RESEARCH.md`), build, test, checkpoint here. Newest cycle first under "Log".

## Baseline (start of the overnight run, 2026-12-06)

- `platform/` from PR #3: Hono API + SQLite (Drizzle) + React/Vite site, four practice modes, studio, moderation.
- 51 tests pass, `tsc --noEmit` clean.
- Gaps found in the audit:
  - No structured logs, request ids, security headers, CSRF check or body size limit.
  - SQLite runs with default pragmas; expired sessions and rate-limit rows are never pruned; no backup command.
  - Learners have no view across decks: what is due today, streak, history.
  - Answers are sent once; a dropped connection loses them.
  - Studio imports only pasted `term | meaning` text; no CSV/Anki import or export.
  - The 2,000-word Korean list in `data/plan/` is not available in the platform.
  - No end-to-end browser tests; no API reference.

## Roadmap

| # | Cycle | Status |
|---|---|---|
| 1 | Server hardening: config validation, pino logs + request id, secure headers + CSP, CSRF, body limits, SQLite pragmas, housekeeping, health/readiness, backup command | done |
| 2 | Korean 2,000-word library as built-in decks (`npm run import:korean`) | in progress |
| 3 | Learner dashboard: due now across decks, streak, daily goal, heatmap, forecast, memory stages, leeches | planned |
| 4 | Offline answer outbox with idempotency keys and retry | planned |
| 5 | Import CSV/TSV and Anki `.apkg`; export CSV | planned |
| 6 | FSRS: per-deck desired retention, leech flag, optional per-learner optimizer | planned |
| 7 | OpenAPI spec + API reference page | planned |
| 8 | Playwright end-to-end tests in CI | planned |
| 9 | Docker image + compose, backup/restore docs | planned |
| 10 | Korean extras: auto romanization, jamo-level typing feedback | planned |

## Log

### Cycle 1: server hardening (done)

**Changed**
- `config.ts`: settings checked with zod; every bad value is listed at once (`ConfigError`); new `HOST`, `PUBLIC_URL`, `LOG_LEVEL`, `LOG_FORMAT`, `TRUST_PROXY`, `SECURE_COOKIES`, `BACKUP_DIR`, `BACKUP_KEEP`, `HOUSEKEEPING_MINUTES`.
- `logger.ts`: pino, JSON in production and pretty in development, secrets redacted.
- `http/app.ts`: request id on every response and log line; one access-log line per request; `secureHeaders` with a CSP; `csrf` Origin check for form posts; body limits (2 MB JSON, 6 MB uploads); 500s return the request id and are logged with the error; `/api/health` (version, uptime) and `/api/ready` (database ping, 503 if down); rate-limit key from the socket address, `X-Forwarded-For` only with `TRUST_PROXY`.
- Fixed: `index.ts` never passed `secureCookies`, so session cookies were never `Secure` even over https; now it follows `PUBLIC_URL`/`SECURE_COOKIES`.
- Fixed: anyone could dodge the sign-in and sign-up rate limits by sending a different `X-Forwarded-For` each time.
- SQLite: `synchronous=NORMAL`, `busy_timeout=5000`, bigger cache, `temp_store=MEMORY`; WAL folded back on close.
- New `MaintenanceStore` port (ping, prune, checkpoint, online backup) with a SQLite adapter.
- `services/housekeeping.ts`: prunes expired sessions and rate-limit rows older than a day, checkpoints the WAL; runs hourly.
- `services/backup.ts` + `npm run backup` / `npm run restore`: consistent copy while running, incremental media copy, keeps the newest N; restore checks integrity, refuses while the server runs and keeps the old database.
- `npm run reset` now keeps backups.
- Graceful shutdown: finish open requests, then close the database (10 s limit).

**Tested**
- 73 tests (22 new): config parsing, request ids, 500 body, health/readiness, CSP and headers, HSTS only with https, CSRF block/allow/public URL, 413, `X-Forwarded-For` spoofing, housekeeping, backup rotation and integrity, restore end to end (child process), restore refusing junk.
- `tsc --noEmit` clean. Production build served by the API, checked in headless Chromium: home, deck, practice, login pages load with no CSP violations or console errors.

**Next**: cycle 2, the built-in Korean decks.
