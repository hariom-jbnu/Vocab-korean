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
| 2 | Korean 2,000-word library as built-in decks (`npm run import:korean`) | done |
| 3 | Learner dashboard: due now across decks, streak, daily goal, heatmap, forecast, memory stages, leeches | done |
| 4 | Offline answer outbox with idempotency keys and retry | done |
| 5 | Import CSV/TSV and Anki `.apkg`; export CSV | in progress |
| 6 | FSRS: per-deck desired retention, leech flag, optional per-learner optimizer | planned |
| 7 | OpenAPI spec + API reference page | planned |
| 8 | Playwright end-to-end tests in CI | planned |
| 9 | Docker image + compose, backup/restore docs | planned |
| 10 | Korean extras: auto romanization, jamo-level typing feedback | planned |

## Log

### Cycle 4: answers survive a dropped connection (done)

**Changed**
- `core/outbox.ts`: a first-in, first-out outbox with injected storage, sender and clock. Network errors, 408, 429 and 5xx retry with exponential backoff and jitter (1 s doubling, capped at 5 minutes); other 4xx become dead letters that are kept and shown, never dropped silently. One flush at a time; unreadable storage starts empty instead of breaking the page.
- `web/outbox.ts`: the outbox in `localStorage`, flushed on each answer, when the browser comes back online, when the tab is shown again and on a timer while answers wait. Signing out sends waiting answers first, so they land in the right account.
- Practice page: answers go through the outbox. An amber note says how many answers are saved on the device while offline; a red one offers Try again / Discard for answers the server refused.
- Server: answers carry a `clientId` (idempotency key, unique per learner via a partial unique index, migration `0002_answer_outbox.sql`) and their real answer time `at`. The progress row and the attempt are written in one synchronous transaction, so the same answer sent twice is stored once (`duplicate: true`). The answer time is never in the future, never over 30 days old, and never before a newer review of the same card.

**Tested**
- 122 tests (11 new): retry classification, backoff bounds, order kept through failures, strict FIFO while the oldest waits, dead letters (retry, discard), reload from storage, single flush, forced flush; server: duplicate answer stored once with the real time and counted on the right day, future/too-old/out-of-order times clamped, malformed keys and times rejected.
- Headless Chromium on the production build: practiced the Spanish deck online, cut the network, kept answering (the amber note appeared and the answer waited in `localStorage`), reconnected: the queue emptied within 2.5 s and the server's stats included the offline answer. No page errors.

**Next**: cycle 5, CSV/TSV and Anki import, CSV export.

### Cycle 3: My learning, the learner dashboard (done)

**Changed**
- `core/stats.ts` (pure): study days that end at 4 a.m. in the learner's own time zone (the browser sends its UTC offset), the forgiving streak ported from the Korean app (one missed day a week forgiven; best streak too), a 14-day forecast with overdue folded into today, memory stages from FSRS stability (learning < 1 day, young < 21, mature < 180, mastered), trouble words (missed in half their recent answers, or 8+ lapses = leech).
- New `learner_settings` table (daily goal) and an `attempts (user_id, created_at)` index: migration `0001_dashboard.sql`. A guest's goal moves into the account on sign-up; an existing account keeps its own on sign-in.
- `ProgressStore` gained `dueByDeck`, `dueByDay`, `answersByDay`, `bestStability`, `trouble` (grouped SQL, day buckets via SQLite date modifiers); answers now record their own time, so stats and the scheduler agree.
- `services/dashboard.ts` + `GET /api/me/dashboard?tz=`, `GET/PATCH /api/me/settings`. A visitor without a session gets an empty view; no guest account is made just to look.
- `/me` page "My learning": KPI tiles (reviews due, streak, goal meter with inline edit, words studied), deck list with per-skill due counts and a Review button to the busiest skill, forecast columns with hover/focus tooltips and a table view, memory-strength meter list, six-month heatmap, trouble words. Charts follow the dataviz rules: one hue per chart, an ordinal teal ramp validated with the palette script (monotone, light end 2.5:1 on white), no legend for single series, keyboard-focusable marks.
- Home: "Welcome back" banner with due reviews, streak and today's answers.
- Header links scroll sideways on phones instead of widening the page (it overflowed at 375 px before).
- Manual: sections for the Korean library and My learning.

**Tested**
- 111 tests (19 new): study-day boundaries for India and New York, end of day, offsets clamped, streak (consecutive, kept until day ends, freeze, broken, best, minimum answers), forecast buckets, stages, trouble rule; dashboard service with a fake clock over a week of history (due per deck and skill, streak 4, activity per day, trouble word), hidden decks left out, goal validation, settings on sign-up/sign-in; HTTP: no guest created on look, data after practice, PATCH settings.
- Headless Chromium (Asia/Kolkata) on the production build with 40 days of sample history: empty state for a new visitor, full dashboard for `demo` at 1280 px and 375 px, no horizontal overflow, no console errors.

**Next**: cycle 4, the offline answer outbox.

### Cycle 2: the Korean 2,000-word library (done)

**Changed**
- `core/library/koreanPlan.ts`: parses `data/plan/*.txt` (the Korean app's curated list), reports bad lines with line numbers, English topic names for the 20 study images, a deterministic mixed order (image words and common words each shuffled, then interleaved, so one topic is never learned all at once), part-of-speech from the English gloss.
- `server/library/korean.ts` + `npm run import:korean`: a library creator `/@korean` (an account nobody can sign in to) with `KR2K` (all 2,000 words, 15 per session) and 29 topic decks with fixed codes (`KD23`… for image days, `KC23`… for common words). Re-running updates in place and keeps card ids by Korean word, so learners keep their progress. If a teacher already owns a code, another code is used and found again next time.
- `npm run seed` now imports the library when `../data/plan` exists.
- Home page: a "Korean library" card with the big deck, its topic decks and a Start button.
- Fixed: for Hindi + English decks the wrong-option picker guessed every 다-word as an adjective (it read the Hindi meaning); it now uses the English gloss.
- API responses over 1 KB are gzipped (the 2,000-word deck: about 1 MB down to well under 200 KB) and deck/creator pages send an ETag (304 on revalidation).

**Tested**
- 92 tests (19 new): parser edge cases, the real list (2,000 unique words, 29 parts, every word with reading and two translated examples, no topic run of 5+, stable order), import end to end, re-import keeping ids and progress, `parts: false`, code collision, HTTP fetch of KR2K, library account cannot sign in, gzip + 304.
- Headless Chromium on the production build: home shows the library card, Start learning opens KR2K with a New word card (지금 / अभी / now with both sentences), recall-first question next; `/@korean` lists 30 decks; no console errors.

**Next**: cycle 3, the learner dashboard.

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
