# Research notes: building the local platform to production grade

This file records what was looked up before each upgrade, what was decided and why. It sits next to `PROGRESS.md`, which tracks what was built. The learning science behind the Korean app (retrieval practice, spacing, successive relearning, interference) is in `../docs/learning-research.md` and still applies here.

## 1. What comparable tools do well

| Tool | What it does that matters here | What we take |
|---|---|---|
| **Anki** | FSRS scheduler with a per-user optimizer, desired retention setting, leech detection (a card that keeps lapsing is tagged and suspended), review heatmap, `.apkg` / CSV import and export | Cross-deck "due today", leech flag, heatmap, import from `.apkg` and CSV, export to CSV |
| **WaniKani** | Clear stages (Apprentice → Guru → Master → Enlightened → Burned), lessons vs reviews kept apart, a dashboard that says "N reviews now, M in the next hours", a review forecast | Named memory stages derived from FSRS stability, a dashboard with due-now and a forecast |
| **Clozemaster / Memrise** | Words always in sentences, frequency-ordered lists, streaks and daily goals | Example sentences stay on every card (already there), daily goal + streak per learner |
| **Quizlet** | Share a set by link, many study modes, import by pasting text | 4-character codes and paste import (already there), more import formats |

Sources: [WaniKani review](https://www.mezzoguild.com/wanikani-review), [Anki vs WaniKani](https://migaku.com/blog/japanese/anki-vs-wanikani), [Clozemaster vs Anki](https://www.clozemaster.com/blog/clozemaster-vs-anki/), [Anki text import](https://docs.ankiweb.net/manual/importing/text-files).

## 2. Spaced repetition (FSRS)

- **Desired retention** trades workload against forgetting. Higher retention means shorter gaps and more reviews; lower retention means more relearning. Anki's optimizer now minimizes workload per unit of knowledge, and the useful range is roughly 0.80 to 0.95. We expose it per deck (teacher default) with 0.90 as the default. [FSRS: the optimal retention](https://github.com/open-spaced-repetition/fsrs4anki/wiki/The-optimal-retention)
- **Per-learner parameters** need a few hundred reviews before an optimizer beats the defaults. The optimizer exists as a Rust/WASI Node binding (`@open-spaced-repetition/binding`). Planned as a later cycle once review logs exist; review logs are already stored (`attempts`).
- **ts-fsrs 6** (Oct 2026) moves to FSRS-7 and **requires Node 24**. The platform targets Node 22 (the version on the dev machine and in CI), and FSRS-7 needs a full review history to migrate learned cards. Decision: stay on ts-fsrs 5 (FSRS-6 model) for now and revisit when Node 24 is the baseline. [ts-fsrs changelog](https://github.com/open-spaced-repetition/ts-fsrs)
- **Leeches**: Anki tags a card as a leech after 8 lapses. We flag (not suspend) at 8 lapses and list leeches on the learner dashboard so they can be fixed with a mnemonic or an edit.

## 3. Server hardening (Hono on Node)

- Hono ships the pieces we need as built-in middleware: `requestId`, `secureHeaders`, `csrf` (Origin check), `bodyLimit`, `timeout`. [Hono secure headers](https://hono.dev/middleware/builtin/secure-headers), [Hono best practices](https://tessl.io/registry/tessl-labs/hono-best-practices)
- `secureHeaders` sets HSTS, `X-Content-Type-Options`, `X-Frame-Options`, COOP/CORP and removes `X-Powered-By`, but **no CSP by default**: we add a CSP that allows only our own origin plus `blob:`/`data:` for media.
- Cookie sessions + JSON APIs still need CSRF protection for form posts (the mock Google page posts a form). The `csrf` middleware rejects unsafe requests whose `Origin` does not match.
- Structured JSON logs (pino) with a request id on every line make errors traceable; pretty output in development only.

## 4. SQLite in production

- `journal_mode=WAL`, `synchronous=NORMAL` (safe in WAL mode, much faster), `busy_timeout=5000`, `foreign_keys=ON`, a bigger page cache, `temp_store=MEMORY`. [better-sqlite3 performance](https://github.com/WiseLibs/better-sqlite3/blob/master/docs/performance.md), [SQLite as a server database](https://dev.to/software_mvp-factory/sqlite-as-your-server-database-wal-mode-pragma-tuning-and-why-litestream-changes-everything-for-51n9)
- Avoid unbounded WAL growth: run `wal_checkpoint(TRUNCATE)` from the housekeeping job.
- **Backups**: better-sqlite3's online `.backup()` API makes a consistent copy while the server runs. Off-site streaming (Litestream) is a production option, documented but not required locally.
- Housekeeping: expired sessions and old rate-limit rows must be pruned, or those tables grow forever.

## 5. Offline-tolerant answers (local-first)

- Answers are the one write learners make constantly, often on flaky mobile networks. Pattern: an **outbox** in the browser, each answer with a client-generated **idempotency key**; the server ignores a key it has already stored. Retry network errors, 408, 429 and 5xx with exponential backoff; never retry 400/401/403/413 (keep them as dead letters for display). [Offline-first sync: idempotency, retry storms and dead letters](https://dev.to/salazarismo/the-hidden-problems-of-offline-first-sync-idempotency-retry-storms-and-dead-letters-1no8), [offline queue replay in PWAs](https://dev.to/crisiscoresystems/offline-queue-replay-and-idempotency-in-offline-first-pwas-3hpg)

## 6. Import formats

- **CSV/TSV**: Anki's text import guesses the separator (tab, `|`, `;`, `,`) and allows `#separator:` / `#columns:` headers. We do the same and map columns by header names (term, reading, meaning, …).
- **Anki `.apkg`**: a zip holding a SQLite collection (`collection.anki2`, or `collection.anki21`; newest exports may add a zstd-compressed `collection.anki21b`). Notes store fields joined by `\x1f`; field names come from the note type JSON in `col.models`. [AnkiDroid database structure](https://github-wiki-see.page/m/ankidroid/Anki-Android/wiki/Database%E2%80%90Structure%E2%80%902026), [anki-apkg-parser](https://github.com/74Genesis/anki-apkg-parser). We can read it with `fflate` (unzip) + `better-sqlite3` (already a dependency), and `fzstd` for the compressed variant.

## 7. Korean specifics

- The repository already holds a curated 2,000-word Korean list with romanization, Hindi and English meanings and two example sentences per word (`data/plan/*.txt`). Shipping it as built-in decks makes the local platform useful on day one.
- `es-hangul` (Toss) offers romanization and jamo disassembly, useful to fill a missing reading and to give letter-level feedback.

## Decisions log

| Date | Decision | Why |
|---|---|---|
| 2026-12-06 | Build on `platform/` (PR #3), not the root app | It is the local-first version: SQLite + local media, swap points for cloud |
| 2026-12-06 | Keep ts-fsrs 5 (FSRS-6) | ts-fsrs 6 needs Node 24; FSRS-7 migration needs full histories |
| 2026-12-06 | pino for logs, Hono built-ins for security | Proven, zero custom crypto or header code |
