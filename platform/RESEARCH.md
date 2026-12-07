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
- **Leeches** ([Anki manual](https://docs.ankiweb.net/leeches.html)): a card failed in review 8 times is tagged a leech and suspended by default; the warning repeats every half threshold (12, 16 …). Advice: edit the card, delete it, or suspend it until interfering words are learned. We warn in practice and let the learner pause the word (all skills), list leeches on the dashboard, and let the teacher change the threshold (4 to 20).
- **Retention range in the app**: 0.80 to 0.97 per deck. Above 0.97 the workload climbs steeply; below 0.80 learners forget too much to stay motivated.
- **Optimizer status (cycle 6)**: `@open-spaced-repetition/binding` 0.6 is in public beta, defaults to FSRS-7 and needs Node 24 ([pkgstats](https://www.pkgstats.com/pkg:@open-spaced-repetition/binding)). Deferred until the platform moves to Node 24, together with ts-fsrs 6.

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
- **What shipped (cycle 5)**:
  - Schema 18 (Anki 2.1.50+) moved note types out of `col.models` into `notetypes` + `fields` tables and separates sub-deck names with `0x1f`; schema 11 keeps JSON in `col.models` / `col.decks` and `::`. The reader handles both, and prefers `collection.anki21b` because new exports put a "please update Anki" stub in `collection.anki2`.
  - Node 22.15+ ships zstd in `node:zlib` (`zstdDecompressSync` with `maxOutputLength`), so `fzstd` is not needed and the output size is capped natively. `better-sqlite3` opens a database straight from a `Buffer` (deserialize), read-only, so nothing is written to disk.
  - The browser unzips the package with `fflate` (2.8 KB gzipped, loaded on demand) and uploads only the collection. A 300 MB deck that is mostly audio sends a few hundred KB.
  - CSV parsing uses **Papa Parse** (MIT, the de-facto browser CSV parser: RFC 4180 quotes, line breaks inside cells, delimiter guessing), also loaded on demand (9 KB gzipped). A hand-written splitter would mishandle quoted commas and newlines.
  - Spreadsheet encodings: Excel's "Unicode text" is UTF-16LE with a BOM; older Korean Windows exports are EUC-KR (CP949). `TextDecoder` covers both; we try strict UTF-8 first.
  - CSV injection (OWASP): cells starting with `=`, `+`, `@`, tab, CR, or `-` followed by a digit/operator get a leading `'` on export. A dash followed by a letter is kept because Korean grammar entries such as `-아요` start that way. Import removes that apostrophe again.
- **Audio (cycle 12)**, from Anki's own source (`rslib/src/import_export/package/`) and checked against packages written by Anki 26.09's Python library:
  - `meta` is a protobuf `PackageMetadata` whose field 1 is the version: 1 = `collection.anki2`, 2 = `collection.anki21`, 3 = `collection.anki21b` (zstd).
  - The `media` entry maps zip entry names (`"0"`, `"1"` …) to file names. Versions 1 and 2 use JSON (`{"0": "학교.mp3"}`); version 3 uses a zstd-compressed protobuf `MediaEntries` list where the position is the entry name, and every media file inside the zip is zstd-compressed too. A ~60-line protobuf reader (varints and length-delimited fields only) covers it; no protobuf dependency.
  - Notes point at audio with `[sound:file.mp3]` in any field. File names are NFC-normalised before lookup (macOS writes NFD Hangul).
  - **Real exports differ from hand-built test files in two ways** that broke reading of every package in the current format (Anki 2.1.50+ with “Support older Anki versions” unticked, the default): the collection keeps SQLite's WAL flag in its header (bytes 18-19 = 2), which an in-memory copy cannot open; and the name columns of `notetypes`, `fields` and `decks` are declared `COLLATE unicase`, a collation only Anki defines, so SQLite disables every index using it and cannot scan `fields` (a WITHOUT ROWID table) at all ("no query solution"). `better-sqlite3` has no API to register a collation. The reader marks its copy as a rollback-journal file and rewrites `unicase` to `NOCASE` in that copy's schema (`writable_schema`, with defensive mode lifted only on the private copy), then reopens it read-only. Two packages made by Anki itself are now test fixtures (`scripts/make-anki-fixtures.py`).
  - The browser still sends only the collection and the two small index files for the preview; the audio the new cards use is uploaded after the teacher confirms, in batches under the body limit. The server checks every file's first bytes (MP3, M4A, OGG, WAV, WebM), not its name.
- **Pictures (cycle 13)**:
  - Browser shrinking: `createImageBitmap` applies EXIF orientation by default ([caniuse: imageOrientation from-image](https://caniuse.com/mdn-api_createimagebitmap_options_imageorientation_parameter_from-image); MDN renamed `none` to `from-image` to match the spec). Canvas `toBlob('image/webp')` works in Chrome and Firefox, but iOS Safari returns PNG instead ([caniuse](https://caniuse.com/mdn-api_htmlcanvaselement_toblob_type_parameter_webp), [WebKit bug 226950](https://bugs.webkit.org/show_bug.cgi?id=226950)); we check `blob.type` and fall back to JPEG on a white background. Re-encoding also drops all metadata.
  - Server stripping is a safety net for anything not made by our page (API uploads, Anki imports, logos, GIFs). JPEG: a segment walk (markers with lengths; inside a scan, `FF 00` is a literal byte and `FF D0`–`D7` are restarts) keeps APP0/JFIF, APP2 `ICC_PROFILE`, APP14 Adobe and the decoding segments, and writes a minimal EXIF block (26 bytes of TIFF) holding only the Orientation tag (0x0112) when it was not 1. PNG: ancillary `tEXt`, `zTXt`, `iTXt`, `eXIf`, `tIME` chunks are dropped (CRCs are per chunk, so the rest stay valid). WebP: `EXIF` and `XMP ` chunks dropped, VP8X flags 0x08/0x04 cleared, RIFF size rewritten. GIF: comment extensions and application extensions other than NETSCAPE2.0/ANIMEXTS1.0 (looping) dropped.
  - A real-browser check (Playwright) confirms a stripped JPEG still decodes and still displays rotated.

## 7. Korean specifics

- The repository already holds a curated 2,000-word Korean list with romanization, Hindi and English meanings and two example sentences per word (`data/plan/*.txt`). Shipping it as built-in decks makes the local platform useful on day one.
- `es-hangul` (Toss) offers romanization and jamo disassembly, useful to fill a missing reading and to give letter-level feedback.
- Measured (cycle 10): es-hangul 2.4's `romanize` matches 1,924 of the 2,000 curated readings (96.2 %). It applies the official sound changes (백마 → baengma, 같이 → gachi), and writes -하다 verbs by pronunciation (sijakada). Its ㄴ-insertion guess misfires on some words (월요일 → wollyoil). Hence: offered to teachers as a button and an import option, never applied silently.
- Letter-level feedback works best aligned (edit-distance backtrace) rather than position by position: one missing syllable would otherwise mark every later syllable wrong. Inside a syllable, naming the part (first consonant, vowel, final consonant) gives a learner something to fix; ㅐ/ㅔ and ㅙ/ㅚ/ㅞ are pointed out as sound-alikes because even native speakers mix them up.
- Many learners practise on a laptop with the keyboard still on English. Reading those keys as 2-set Korean (`rkqkd` → 가방) and saying so is kinder than marking the answer wrong; plain romanization still does not count, because the task is to write Hangul.

## 8. Packaging and running (Docker)

- **Bundle the server** instead of running `tsx` in production: one esbuild pass (already a dependency of Vite and tsx) turns the TypeScript server into plain ES modules in about 100 ms. Start-up is faster, memory lower, and the runtime image needs no compiler. npm packages stay external, so native modules (`better-sqlite3`) load normally.
- **Base image**: `node:22-bookworm-slim` (glibc, so `better-sqlite3` uses its prebuilt binary; Alpine/musl would compile it). Distroless was considered: smaller, but no shell for the first-start script, `docker compose exec` debugging or `sh -c` in the smoke test. The image is overridable (`NODE_IMAGE`) to pin a digest.
- **Hardening that costs nothing**: run as UID 1000, read-only root file system with `/tmp` as tmpfs, `cap_drop: ALL`, `no-new-privileges`, port on 127.0.0.1 by default, `init: true` (tini) for signal forwarding, health check through the app's own `/api/ready` with plain `node -e fetch` (no curl in the image).
- **SQLite in a container**: the database must sit on a volume, not the container layer; WAL needs the `-wal`/`-shm` files beside it, so the whole `/data` folder is the volume. Backups are switched to rollback-journal mode so a single file is a complete copy that opens anywhere, including read-only mounts.
- **First start vs. later starts**: decided by whether `vocab.db` exists, so a restart, an image upgrade or a restored backup never re-imports over real data.

## 9. Offline practice and installing the app (cycle 14)

- **What practice needs from the network**: the deck (`GET /api/decks/code/:code`), the learner's memory per skill (`GET /api/progress/:deckId`), who is signed in (`/api/me`, `/api/config`), recordings and pictures (`/media/:id`). Answers already go through the localStorage outbox (cycle 4), so only reads need to work offline.
- **Library**: [vite-plugin-pwa](https://vite-pwa-org.netlify.app/) 2.0 (MIT; Vite 3–8, Node ≥ 20.19) generates a [Workbox](https://developer.chrome.com/docs/workbox) 7.4 service worker with the build's precache list and our runtime routes. Hand-writing a service worker would mean maintaining the precache manifest, revisioning and range-request handling ourselves.
- **Strategies**: the site shell is precached (navigations fall back to `index.html`, except `/api/` and `/media/`); decks and learner data are **network first** with a 5 s timeout (fresh when online, last copy when not); media is **cache first** (ids never change) with Workbox's range-request support, because `<audio>` asks for byte ranges and a 206 response cannot be cached; "Save for offline" therefore fetches each file whole.
- **Updates**: `registerType: 'prompt'`. An automatic update reloads open tabs, which would end a practice session; the page shows "A new version is ready · Reload" instead. `sw.js`, the manifest and `index.html` are sent with `Cache-Control: no-cache`.
- **Shared devices**: the Cache API keys by URL, not by account, so the learner cache (identity and progress) is emptied whenever the signed-in account changes. Deck words and media are not personal and stay until removed.
- **CSP**: no change needed. The worker and manifest are same-origin (`worker-src` and `manifest-src` fall back to `'self'`), and registration runs from our bundle (`injectRegister: false`), not an inline script.
- **Known limit**: progress shown offline is the last copy fetched; answers given offline are applied by the server when sent, so a second offline session may show a word again that the first already reviewed.
- **Audit**: `workbox-build` brings `glob` 11 and `minimatch` 10, which have moderate advisories (in glob, an `AbortSignal` cancellation bypass and an absolute `ignore` pattern bypass; in minimatch, a denial of service through pattern amplification and an `escape()` mismatch). They run only at build time over our own `dist/` files, so they are not reachable by users; the production audit stays clean.
- Testing: Playwright's `context.setOffline` also cuts the service worker's network (Chromium), so the browser test opens the home page, a saved deck and its picture with no connection, checks `response.fromServiceWorker()`, and sees the outbox drain afterwards.

## 10. A learner's own data: download, delete, shared devices (cycle 15)

- **What is expected**: the GDPR gives people a copy of their data "in a structured, commonly used and machine-readable format" (Art. 20) and erasure "without undue delay" (Art. 17) ([text](https://www.legislation.gov.uk/eur/2016/679/chapter/III/section/3/data.html)). App stores ask the same of apps with accounts: Apple requires deletion to start inside the app and to remove the account record with its data, not just deactivate it ([guideline 5.1.1(v)](https://developer.apple.com/help/app-review/guideline-reference/5-1-1-account-deletion), [guidance](https://developer.apple.com/support/offering-account-deletion-in-your-app)). Learners on this site are often minors and schools, so both belong in the product, not a support email.
- **Export format**: one JSON document (`format: vocab-platform-account`, `version: 1`) built from explicit column lists, so a new secret column can never leak by accident. Uploads are listed as URLs instead of bundled into a zip: the JSON stays small and streamable, and the files are already reachable at those URLs. Answers keep their real time and result, so the file is enough to rebuild the learner's history elsewhere.
- **Deleting**: one SQLite transaction removes the creator page, its decks (cards cascade, and with them every learner's progress and paused words on those cards), the account's answers (the answer log has no foreign keys), and the user row (sessions, progress, paused words and settings cascade). Reports it filed stay for moderators under one random `deleted-…` id, so two reports from the same person still count once toward auto-flagging. Other learners' answer logs on the deleted decks stay theirs (their streaks and history do not change). Upload files are removed after the commit; if that fails, the nightly sweep of unused uploads removes them.
- **Confirming**: typing the account's name (a named confirmation, as for deleting a repository on GitHub) plus the password for password accounts, so an unattended signed-in browser cannot delete the account ([OWASP: re-authenticate before sensitive actions](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html)). Google-only accounts would need a round trip to Google to re-authenticate; the typed name is the guard there. Tries are rate limited (10 per 15 minutes per account) so the endpoint cannot be used to guess passwords.
- **Last admin**: refused, like `admin demote`, so a site never ends up with nobody who can handle reports.
- **Backups and logs**: database backups made before a deletion keep their copy until rotated out (14 by default); request logs never contain request bodies, and rate-limit rows (which name account ids) are pruned after 24 hours. Both are stated in the manual.
- **Shared devices and the outbox**: the outbox (cycle 4) sent whatever was queued under whichever account the cookie belonged to. If Ana's offline answers were still waiting when Ben signed in on the same tablet, they would have gone into Ben's progress. Now every queued answer carries its account id; only the signed-in account's answers are sent, others wait ("held") until that account signs in there again, and the server refuses (409 `other-account`, nothing stored) an answer whose `forUser` is not the session's account, which also covers another tab switching accounts. A guest who signs in straight from a guest session hands their answers to the account, matching the server, which merges the guest's progress. Nothing is sent before the page knows who is signed in.
- Testing note: with a service worker in control, Playwright's offline emulation let one queued POST through in Chromium; the shared-device browser test therefore blocks service workers and holds `/api/progress` back with `page.route` instead.

## 11. Passwords and signed-in devices (cycle 16)

- **Rules for new passwords** ([NIST SP 800-63B rev. 4](https://pages.nist.gov/800-63-4/sp800-63b/authenticators), §3.1.1.2): no composition rules and no forced rotation; allow at least 64 characters (we allow 200); compare the *whole* password against a blocklist of common and breached passwords, and against context words (the service name, the username and derivatives); say why a password is refused. NIST now asks for 15 characters when a password is the only factor and allows 8 with a second factor; OWASP ASVS 5 keeps 8 as the floor and recommends 15. We keep 8 for now (existing accounts, young learners on phones) and steer to passphrases in every hint; raising it is a one-line change in `services/passwords.ts`. Sign-in is never checked against the new rules.
- **Blocklist**: SecLists' `10k-most-common.txt` (MIT; from Mark Burnett's public password research), keeping the 2,087 entries of 8 or more characters, lower-cased and compared case-insensitively. Generated into `services/commonPasswords.ts` by `scripts/make-password-list.mjs` (21 KB, server only). A larger breach corpus (Pwned Passwords) would need a 1 GB download or an online k-anonymity lookup; neither fits a local-first server.
- **Context words**: the password's letters (digits and signs removed, look-alikes such as `@` and `0` inside words read as letters) must not equal the username, the display name, the site's words or a few words every guesser tries (`password`, `qwerty`, `letmein`), forwards or backwards. `mina2024!`, `P@ssword99!` and `v0cab123` are refused; `mina likes kimchi stew` is fine.
- **Changing the password** (ASVS 5 V6.2.2–6.2.3, V7.4.3): needs the current password, rate limited to 10 per 15 minutes per account; every session of the account ends and the browser gets a new session token, so a stolen cookie stops working. Google-only accounts have no password to change.
- **Signed-in devices**: each session stores a coarse label derived from the User-Agent at sign-in ("Chrome on Android"); the header itself is not kept, since full User-Agent strings help fingerprinting. Sessions are listed by an id derived from the token hash (neither the token nor its hash leaves the server), and can be ended one by one or all at once. The labels are part of the data download.
- Not done: email (there is no mail server in a local install), so no password reset by email and no "new sign-in" notices; admins can reset access with the admin command if needed later.

## Decisions log

| Date | Decision | Why |
|---|---|---|
| 2026-12-06 | Build on `platform/` (PR #3), not the root app | It is the local-first version: SQLite + local media, swap points for cloud |
| 2026-12-06 | Keep ts-fsrs 5 (FSRS-6) | ts-fsrs 6 needs Node 24; FSRS-7 migration needs full histories |
| 2026-12-06 | pino for logs, Hono built-ins for security | Proven, zero custom crypto or header code |
| 2026-12-06 | Papa Parse for CSV, fflate for zip, built-in zlib zstd; Node >= 22.15 | Proven parsers for the tricky parts; one dependency fewer than `fzstd` |
| 2026-12-06 | Imports are previewed, then created through the normal create-deck API | One validation path; nothing half-imported is stored; the mapping step can be shared by every format |
| 2026-12-06 | Raise the per-deck limit from 500 to 2,000 cards; longer imports split into parts | Matches the built-in 2,000-word deck; the hourly create limit (10) caps one import at 20,000 words |
| 2026-12-06 | Leeches: warn and offer to pause, per-learner pause table across skills | Silent suspension surprises learners in a teacher's deck; a word is one thing to the learner, not four skills |
| 2026-12-06 | Desired retention as a deck rule (80–97 %) | The teacher knows the goal (exam cram vs long-term); FSRS supports it directly |
| 2026-12-06 | OpenAPI from a route list + `z.toJSONSchema`, not `@hono/zod-openapi` | No rewrite of 38 routes into `createRoute`; bodies still come from the validating schemas; a test diffs the list against `app.routes` so it cannot drift |
| 2026-12-06 | Own API reference page instead of Swagger UI / Scalar | Those load from a CDN (blocked by our CSP, and not local-first) or add megabytes; the page is ~5 KB and matches the site |
| 2026-12-06 | Playwright + axe-core for browser tests; production build on a fresh seeded DB | Tests what users get (built assets, CSP, real SQLite); axe catches contrast and labelling problems unit tests cannot |
| 2026-12-06 | Pin `@playwright/test` exactly and override axe's `playwright-core` to match | One Playwright version, so the browser build and the types agree |
| 2026-12-06 | Anki audio and images not imported yet | Needs the media index (JSON or zstd+protobuf) and a media quota; text is the core value, TTS covers sound |
| 2026-12-06 | Bundle the server with esbuild; `npm start` and Docker run `node dist/server/index.js` | No TypeScript compiler at run time; the browser tests exercise the same bundle that ships |
| 2026-12-06 | Debian slim Node image, not Alpine or distroless | Prebuilt `better-sqlite3`; a shell for the first-start script and `exec` debugging |
| 2026-12-06 | No default admin in production images; `admin promote` command instead | A known password on a public server is the classic mistake; sample data stays opt-in (`SEED_DEMO`) |
| 2026-12-06 | Plain `docker build` in CI, no third-party build actions | Fewer moving parts; the build takes under 30 s without a cache |
| 2026-12-06 | es-hangul for romanization and 2-set key reading, loaded on demand | Proven library (Toss) for the hard parts (sound changes, IME composition); a lazy 7 KB chunk keeps it off pages that do not need it |
| 2026-12-06 | Automatic romanization is a teacher action, not a silent fill at save time | 96 % agreement is good, not perfect; the teacher sees and can correct each reading, and stored data stays explicit |
| 2026-12-06 | `@hono/node-server` 2.x for the double-decoding fix (GHSA-rmxm-3fg6-px4f) | We serve the site with `serveStatic`; 2.x only drops Node 18 and the Vercel adapter |
| 2026-12-06 | Accept the dev-only esbuild advisory inside drizzle-kit | Affects esbuild's dev server, which we never run; the offered fix downgrades drizzle-kit. CI audits production packages only |
| 2026-12-06 | Dependabot with grouped minor/patch updates; majors one by one | Keeps PR noise low while advisories still arrive within a week |
| 2026-12-06 | Upload Anki audio after the teacher confirms, only the files the cards use | Previews stay fast; unused recordings in big shared decks never take space |
| 2026-12-06 | Per-account upload quota (`MEDIA_QUOTA_MB`, 500 MB) and removal of unused uploads after 24 h | One import can bring thousands of files; abandoned imports should not stay forever |
| 2026-12-06 | Rewrite `COLLATE unicase` in a private in-memory copy instead of a native collation | `better-sqlite3` cannot register collations; the importer only scans whole tables, so index order does not matter |
| 2026-12-06 | Keep two real Anki-exported packages as fixtures | Hand-built fixtures passed while every real export in the current Anki format failed |
| 2026-12-07 | Type every upload by its bytes in a wrapper around the media store | The browser's claimed type is not evidence; one wrapper covers the local folder and any future cloud adapter |
| 2026-12-07 | Strip picture metadata with our own chunk walkers, not sharp/libvips | No native dependency or decoder attack surface; pixels are never decoded, only copied |
| 2026-12-07 | Keep EXIF orientation, drop everything else | Without it portrait phone photos display sideways; orientation reveals nothing about the person |
| 2026-12-07 | Shrink and re-encode photos in the browser (1,280 px, WebP, JPEG on Safari) | 12 MB photos fit the 2 MB limit, upload fast on phones, and arrive without metadata |
| 2026-12-07 | No picture next to multiple-choice questions | It would show the answer; pictures appear wherever the meaning is shown |
| 2026-12-07 | vite-plugin-pwa (Workbox) for the service worker | Proven, maintained, precache manifest and range requests included; no runtime dependency in the page beyond the 2 KB registration |
| 2026-12-07 | "Save for offline" per deck instead of caching every deck visited | A 2,000-word deck with audio can be tens of MB; the learner chooses what lives on the phone |
| 2026-12-07 | Updates wait for a click (prompt), never auto-reload | Reloading mid-session loses the round in progress |
| 2026-12-07 | Empty the learner cache when the account changes | Cache keys ignore cookies; a shared device must not show one learner another's progress |
| 2026-12-07 | Accept the build-time glob/minimatch advisories from workbox-build | Not reachable at run time; forcing major-version overrides would be riskier than the advisories |
| 2026-12-07 | Data export as one JSON file with explicit columns; uploads as links | Machine-readable (GDPR Art. 20) and small; explicit columns keep password hashes and tokens out even when the schema grows |
| 2026-12-07 | Delete in one transaction, files after commit; reports kept under a random id | All or nothing in the database; moderation history survives without naming the person; two reports still count as one reporter |
| 2026-12-07 | Confirm deletion with the typed account name plus the password | Named confirmation prevents slips; re-entering the password stops anyone at an unattended signed-in browser |
| 2026-12-07 | Tag queued answers with their account; the server refuses a mismatch | On shared devices one learner's offline answers must never land in another's progress, even across tabs |
| 2026-12-07 | NIST-style password rules: blocklist and context words, no composition rules, minimum 8 | Blocks the passwords attackers try first without the rules that make people write passwords down; 15 is one constant away |
| 2026-12-07 | Blocklist from SecLists' 10k list, shipped in the server | MIT, 21 KB, works offline; online breach lookups would send hash prefixes to a third party from every install |
| 2026-12-07 | Password change ends every session and rotates the current one | A thief holding a session must not survive the owner changing the password |
| 2026-12-07 | Store a coarse device label per session, not the User-Agent | Enough for the owner to recognise a device; less data that could fingerprint them |
