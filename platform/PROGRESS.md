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
  - Studio imports only pasted `term | meaning` text; no CSV/Anki import or export. (Fixed in cycle 5.)
  - The 2,000-word Korean list in `data/plan/` is not available in the platform.
  - No end-to-end browser tests; no API reference.

## Roadmap

| # | Cycle | Status |
|---|---|---|
| 1 | Server hardening: config validation, pino logs + request id, secure headers + CSP, CSRF, body limits, SQLite pragmas, housekeeping, health/readiness, backup command | done |
| 2 | Korean 2,000-word library as built-in decks (`npm run import:korean`) | done |
| 3 | Learner dashboard: due now across decks, streak, daily goal, heatmap, forecast, memory stages, leeches | done |
| 4 | Offline answer outbox with idempotency keys and retry | done |
| 5 | Import CSV/TSV and Anki `.apkg`; export CSV | done |
| 5b | Import Anki audio (media index, quota); read real Anki 2.1.50+ exports (cycle 12) | done |
| 6 | FSRS: per-deck desired retention, leech warning, paused words | done |
| 6b | Per-learner FSRS optimizer (needs `@open-spaced-repetition/binding`, Node 24) | planned |
| 7 | OpenAPI spec + API reference page | done |
| 8 | Playwright end-to-end tests in CI | done |
| 9 | Docker image + compose, backup/restore docs | done |
| 10 | Korean extras: auto romanization, jamo-level typing feedback | done |
| 11 | Dependency security: patched static-file advisory, audit in CI, Dependabot | done |
| 13 | Pictures on words: shown in practice, editor upload, Anki import, metadata stripped from every upload | done |
| 14 | Installable app and offline practice: service worker, Save for offline, offline notice, update prompt | done |
| 15 | Learner data rights: download all my data, delete my account; queued answers stay with their account on shared devices | done |
| 16 | Account security: password rules (NIST), change password, signed-in devices, change name | done |
| 17 | First load on phones: code splitting, build-time brotli, settings in the page, deck preload, size budget in CI | done |
| 18 | Forgotten passwords: admin-made one-time reset links (Admin page and command line), labelled sign-in form | done |
| 19 | Phones: no sideways scrolling, a Menu button for the header, 44 px tap targets, WCAG 2.2 checks in every browser test | done |
| 20 | Monitoring: Prometheus metrics behind a token, optional Prometheus with tested alert rules; previous session ends on sign-in | done |

## Log

### Cycle 20: know when something goes wrong (done)

**Audit**
- Only logs and health checks: no error rates, no slow-route view, no growth numbers, nothing to alert on, and no way to notice that backups had stopped.

**Research** (RESEARCH.md §15): RED method and golden signals, Prometheus naming and cardinality, prom-client vs `@hono/prometheus` vs OpenTelemetry, token access, alert thresholds.

**Changed**
- `src/server/metrics.ts`: request counter and duration histogram by method, route pattern and status; `vocab_answers_total{skill}`; `vocab_auth_events_total{event}`; `vocab_build_info`; state gauges read when scraped (accounts by kind, sessions, decks, words, open reports, database and upload bytes, last backup and last housekeeping times); Node process metrics in the server.
- `GET /metrics` only when `METRICS_TOKEN` (16+ characters) is set, for `Authorization: Bearer <token>`; `no-store`; in the OpenAPI document. Authorization headers are redacted from logs.
- `docker/monitoring/`: `prometheus.yml` (token from a file), `alerts.yml` (7 rules with what-to-do descriptions), `alerts.test.yml` (promtool unit tests). `compose.yaml` has a `monitoring` profile that runs Prometheus 3.16 with the token as a secret.
- CI: `promtool check config` and `promtool test rules`; the Docker smoke test checks that metrics need the token and contain requests, the sign-up, process metrics and the backup time.
- Security fix: signing in or up ends the browser's previous session, so a guest's token no longer stays valid for the account it became.

**Verified**
- 9 new unit tests (metrics: off without a token, 401 with a wrong one, route patterns not paths, answers counted once, account events, state gauges, backup and housekeeping times, valid text format; config; the old guest session ends). 256 unit tests pass.
- Locally: Docker image builds, the smoke test passes, and `docker compose --profile monitoring up` shows the app target up and all 7 rules healthy in Prometheus.


### Cycle 19: every page works on a phone (done)

**Audit** (every page at 375 px and 1280 px)
- The manual was 784 px wide on a 375 px phone: one long code line widened the whole page.
- The header's links scrolled sideways out of view; on a phone, Manual, Admin and the account page could not be reached from the header.
- About 25 kinds of controls were smaller than 44 px to tap: header links (32 px), Copy link (16 px), Report (20 px), the small play buttons (22 px), editor and sign-in tabs (32 px), Quit, Change name.
- The word list's flag button had no name for screen readers (just "⚑").

**Research** (RESEARCH.md §14): WCAG 2.2 target sizes (2.5.8 AA 24 px, 2.5.5 AAA 44 px), CSS grid min-content sizing, the WAI-ARIA disclosure navigation pattern.

**Changed**
- Manual: the column fits the screen (`minmax(0, 1fr)`), code scrolls inside its box, and phones get a Contents list.
- Header: below 768 px a Menu button opens the same links in 48 px rows (account and Sign out included); closes on a new page, Escape (focus back to the button) or a tap outside. The admin link is now called Admin (it holds reports and reset links).
- Tap sizes: `.btn` is at least 44 px tall; a `tap` class makes small text buttons and links 44 by 44 without changing their look; play pills sit in a 44 px tap area; file pickers have a proper button.
- The word list's flag button is named "Report this word".
- Browser tests: `e2e/layout.spec.ts` checks 16 pages at 375 and 1280 px for sideways scrolling and small controls, and the menu by keyboard; axe now runs its WCAG 2.2 AA rules too and waits for transitions to finish before checking contrast.

**Verified**
- 33 browser tests pass (2 new); 247 unit tests pass; first-load JavaScript 82.4 KB of 95 KB.
- Follow-up after CI: on the CI machine's fonts the home page's sample-deck grid was 7 px too wide at 375 px (a grid column cannot shrink below a truncated title's full width) and selects were 43 px. Grids now use `grid-cols-1` (minmax(0, 1fr)), inputs and selects are at least 44 px, long words in the manual wrap, file pickers fit their box, and the layout test also checks 320 px (WCAG 1.4.10 Reflow) so font differences have room.


### Cycle 18: a way back in after a forgotten password (done)

**Audit**
- A learner who forgot their password could not get back in, and an admin could not help without editing the database. There is no mail server in a local install and most accounts have no email.
- The sign-in form had placeholders instead of labels, and its two "Sign in" buttons (the tab and the submit) looked the same to screen readers.

**Research** (RESEARCH.md §13): emailed links, security questions, recovery codes and admin help compared; OWASP Forgot Password Cheat Sheet.

**Changed**
- New table `password_resets` (migration `0005`): hash of the secret, account, who made it, expiry, when used.
- `services/recovery.ts`: make a link (24 hours, single use, a newer one retires older ones), check it, set the new password with it. Setting it, marking the link used and ending every session of the account happen in one transaction; nobody is signed in by it. One answer (410) for every unusable link.
- API: `POST /api/admin/reset-links` (admins, `no-store`), `POST /api/auth/reset/check`, `POST /api/auth/reset`; in the OpenAPI document.
- Admin page: **Help someone sign in** makes the link and copies it. `npm run admin -- reset-link <username>` does the same on the server.
- `/reset-password#secret` page: reads the secret, removes it from the address bar, greets the account, asks for the new password (same rules as sign-up), then opens sign-in with the username filled in.
- Sign-in: visible labels, "Forgot your password?" explains what to do, the mode switch is a pressed/unpressed toggle.
- The data download lists past reset links (times only); housekeeping deletes spent links after 30 days.
- Fixed a race from cycle 17 seen in one browser-test run: while a stale page file triggers a reload, the page now keeps its loading note instead of throwing; offline, it no longer reloads into the browser's "no internet" screen.

**Verified**
- 9 new server tests: the whole flow and sessions ending, one answer for bad, used and expired links, hash-only storage, newer link retires older, weak password refused with the link still usable, two simultaneous uses (one wins), admins only and `no-store`, address from `PUBLIC_URL`, command line, data download and housekeeping.
- 2 new browser tests (with accessibility checks): admin makes the link, learner sets a new password and signs in, the other device is signed out, the link is spent; the sign-in page's help.
- Totals: 247 unit tests and 31 browser tests pass; first-load JavaScript 82 KB of the 95 KB budget.


### Cycle 17: a faster first visit on phones (done)

**Audit**
- Every page downloaded all of the site's code: 457 KB (143 KB gzip), of which the studio, editor, manual and admin pages are never used by most learners.
- The home page drew nothing until `/api/me` and `/api/config` answered; a deck link fetched the deck only after all scripts had run. On Slow 4G with a 4x slower CPU the home page's LCP was 1.74 s.
- Scripts were gzipped on every request; nothing stopped the bundle from growing.

**Research** (RESEARCH.md §12): source-map attribution of the bundle, React.lazy, build-time brotli with `serveStatic({ precompressed })`, preload matching rules.

**Changed**
- Studio, editor, import, admin, manual, API reference, My learning, account and sign-in pages load when first opened (`src/web/pages/lazy.tsx`); the practice code loads while the deck page is read. A loading note appears only after 300 ms.
- A page file that cannot be fetched reloads the tab once (stale tab after a release), then shows "This page could not load" with a Reload button.
- Build makes `.br` and `.gz` copies of hashed files; the server sends them (`Content-Encoding: br`, `Vary`).
- The server writes the site settings into the page and, on `/p/CODE`, preloads the deck (`server/http/page.ts`); the home page no longer waits for the session to draw.
- `npm run size` checks first-load JavaScript (95 KB), CSS (10 KB) and the largest page file (25 KB), brotli; CI runs it after the build. `npm run perf` measures a first visit on a throttled phone.

**Measured** (median of 3, Slow 4G + 4x CPU, first visit): home LCP 1.74 → 1.3 s, scripts 145 → 86 KB; deck link LCP 1.47 → 1.14 s; practice LCP 1.25 → 1.0 s. First-load JavaScript 82 KB brotli.

**Tested**
- 238 unit tests (3 new: settings in the page, deck preload only on deck links, a hostile Host header cannot break out of the data block).
- 29 browser tests (4 new): the home page loads no lazy page and does not call `/api/config`; a deck link makes exactly one deck request and fetches the practice code ahead; scripts arrive as brotli with a year of caching; a page file that fails to load shows the way out (accessible), and going elsewhere clears it. The offline test still passes with split files.

**Left for later**: self-hosting or subsetting fonts is not needed (system fonts); an image CDN for pictures; HTTP 103 Early Hints for the entry script.

### Cycle 16: passwords and signed-in devices (done)

**Audit**
- Members could not change their password or their name, and could not see or end other sessions: a password typed on a school computer stayed valid, and a stolen session cookie lived 30 days with nothing the owner could do.
- Sign-up accepted any 8 characters, including `password`, `12345678` and the username with digits.

**Research** (RESEARCH.md §11): NIST SP 800-63B rev. 4 (blocklist, context words, no composition rules, length), OWASP ASVS 5 (change needs the current password; end other sessions), SecLists' common-password list.

**Changed**
- **Password rules** for sign-up and password changes: at least 8 characters, no composition rules; refused if among the 2,087 most common passwords of that length, a run or repeat, or built from the username, the name or the site (look-alike characters included). Every refusal says why. Sample accounts (`npm run seed`) keep their documented passwords.
- **Change password** (`POST /api/me/password`): current password required, 10 tries per 15 minutes; every session ends and this browser gets a new one.
- **Signed-in devices** (`GET/DELETE /api/me/sessions`, `DELETE /api/me/sessions/:id`): each session is labelled at sign-in ("Firefox on Mac"; the User-Agent itself is not stored, migration `0004`), listed with this device first, and can be signed out one by one or all at once. Labels are in the data download.
- **Change name** (`PATCH /api/me`), in place on the account page (Enter saves, Escape keeps the old one).
- Account page: Password and Signed-in devices sections; the sign-up hint now suggests passphrases.

**Tested**
- 235 unit tests (15 new): the rules (common, runs, context words with look-alikes, long passphrases accepted), sign-up refusals with reasons, sign-in unaffected, password change (wrong current, same as before, weak, Google account, rate limit, other browsers and the old cookie signed out, new password works), device labels for 8 browser/system pairs, listing and ending sessions (not another account's), name changes.
- 25 browser tests (1 new): rename, change the password, the phone session disappears from the list and is signed out; accessibility checked with the forms filled.

**Left for later**: password reset and sign-in notices by email (needs a mail adapter); a 15-character minimum or a second factor; showing when each device was last used.

### Cycle 15: your data, and shared devices (done)

**Audit**
- A learner could not see or take away what the site stores about them, and could not delete their account; only an operator with database access could. App stores and the GDPR expect both inside the product, and learners here are often school students.
- The answer outbox (cycle 4) sent queued answers under whoever was signed in when they finally went out. On a shared tablet, one learner's offline answers could land in the next learner's progress.
- Nothing linked answers, media rows or creators to users by foreign key, so a naive `delete from users` would have failed (creators) or left personal rows behind (answers, uploads).

**Research** (RESEARCH.md §10): GDPR Art. 17 and 20, Apple 5.1.1(v), OWASP re-authentication; what to keep (moderation reports, other learners' answer logs) and what to remove.

**Changed**
- **Download my data** (`GET /api/me/export`): one JSON file with the account (no password hash, no tokens), settings, creator page, decks with every word, memory state per word and skill, every answer, paused words, reports filed and uploads as links. `no-store`, 10 an hour.
- **Delete my account** (`DELETE /api/me`): typed account name plus password (guests type `delete`), 10 tries per 15 minutes; one transaction removes the creator page, decks, words (and everyone's progress on them), the account's answers, progress, paused words, settings and sessions; reports it filed stay under a random id; then its unused upload files are removed and the browser is signed out. The only admin is refused.
- **Your account page** (`/account`): who is signed in, Download my data, what waits on this device, and the delete form (button stays off until the name matches). Linked from your name in the top bar, the footer and My learning.
- **Outbox per account**: each queued answer carries its account id; only the signed-in account's answers are sent and others wait ("held") without blocking; a guest who signs in brings theirs along; nothing is sent until the page knows who is signed in. The server refuses an answer whose `forUser` is not the session's account (409 `other-account`, nothing stored), so another tab switching accounts cannot mix them either. The stored format moved to `{ owner, items }` and still reads the old list.
- OpenAPI documents both routes and the new 409.

**Tested**
- 220 unit tests (14 new): export contents and absence of secrets; delete removes every row naming the account (checked across all tables), its decks, words, files and other learners' progress on them, while their answer logs and reports stay; wrong name, wrong or missing password, last admin, rate limits; answers naming another account are refused without creating a guest; the outbox holds, adopts, survives reloads and reads the old format.
- 24 browser tests (2 new, with accessibility checks): download and delete from the account page; on one browser Ana's held answers are not sent while Ben is signed in and go out when Ana signs in again.

**Left for later**: a zip export with the upload files themselves; a grace period (undo for a few days) before deletion; Google re-authentication before deleting a Google-only account.

### Cycle 14: installable app and offline practice (done)

**Audit**
- Answers already survived a dropped connection (outbox, cycle 4), but nothing else did: without a network the site would not open, and a deck, its progress, recordings and pictures could not load. Learners practise on phones, often on the move.

**Research** (RESEARCH.md §9)
- vite-plugin-pwa 2.0 + Workbox 7.4 over a hand-written worker: proven, generates the precache list per build, handles revisioning and audio byte ranges. Compatible with Vite 7 and our CSP without changes.

**Changed**
- **Installable**: web app manifest, icons (192/512, maskable, Apple touch) rendered from one SVG by `scripts/make-icons.mjs`, theme colour; the favicon is now a file instead of an inline data URL.
- **Service worker** (production builds): precaches the site; decks and learner data network first (5 s), recordings and pictures cache first with range requests. `sw.js`, the manifest and `index.html` are served `no-cache`.
- **Save for offline** on each deck page: keeps the words, progress for all four skills, every recording and picture (4 at a time, with a counter), plus who is signed in. "Saved on this device" on the home page lists saved decks; Update and Remove (files shared with another saved deck are kept).
- **Offline notice** under the top bar, and **"A new version is ready · Reload"** instead of reloading under a learner mid-session.
- **Shared devices**: when the signed-in account changes, the cached identity and progress are dropped.
- Buttons no longer animate opacity: a button that turned enabled was caught half-faded by the accessibility check (a real flicker, and a flaky test).

**Tested**
- 206 unit tests. 22 browser tests, 3 runs in a row: a deck with a picture is saved, the network is cut, the home page comes from the service worker, the deck opens and its picture decodes from the device, answers wait in the outbox and are sent when the network returns; Remove empties the media cache. The manifest, its icons and the `no-cache` headers are checked.

**Left for later**: answers given offline are not applied to the cached progress until they reach the server (a second offline session may repeat a word); background sync for the outbox; "Save for offline" for a creator's whole page.

### Cycle 13: pictures on words, and private uploads (done)

**Audit**
- Cards have had an `imageMediaId` since the start, and the API accepted one, but no screen ever showed it and teachers had no way to add one. Anki imports dropped pictures.
- `/api/media` stored files under the type the browser *claimed*. An HTML or SVG file labelled `image/png` was stored (and served as PNG with `nosniff`, so not run, but still kept).
- Phone photos carry EXIF: GPS position, time, camera serial. Every uploaded picture (logos included) was served with it to every learner.

**Research** (RESEARCH.md §6)
- `createImageBitmap` applies EXIF orientation by default in current browsers (the spec renamed `none` to `from-image`), so a canvas re-encode bakes it into the pixels. iOS Safari cannot encode WebP from a canvas (WebKit bug 226950), so the browser code checks the blob type and falls back to JPEG on white.
- No image library is needed on the server to remove metadata: JPEG, PNG, WebP and GIF are chunked formats, and the pixel data can be copied unchanged.

**Changed**
- **Every upload is typed by its bytes** (`checkedMediaStore` wraps any media store, so a future S3 adapter gets it too): PNG, JPEG, WebP, GIF, MP3, M4A, OGG, WAV, WebM; HEIC/AVIF photos are not mistaken for MP4 audio; SVG and HTML are refused.
- **Pictures lose their metadata on the server**: JPEG keeps JFIF, the ICC colour profile, Adobe and the decoding segments, plus a minimal EXIF with *only* the orientation (so portrait photos stay upright); comments, XMP, IPTC, MPF and anything after the end marker go. PNG drops text, time and EXIF chunks; WebP drops EXIF/XMP and clears their flags; GIF drops comments and non-looping application blocks. A picture whose structure does not add up is refused.
- **Editor**: Words → "Audio and pictures (optional)": per word, a recording and a picture, each with remove. Photos are shrunk in the browser (longest side 1,280 px, WebP 0.85, JPEG on Safari): a 12 MB phone photo becomes about 150 KB. GIFs are sent as they are (animation kept).
- **Practice**: the picture shows when a word is met, after each answer, when the meaning is revealed in reading rounds, and with the prompt in writing rounds. Never with a multiple-choice question, where it would give the answer away. Fixed-height box, so nothing jumps while it loads.
- **Anki import**: `<img src>` in fields (quoted, unquoted, entity- or %-encoded) brings the picture along, like audio. The batch route is now `POST /api/studio/import/media`; a file whose bytes do not match its name's kind is skipped with a reason; pictures over 2 MB are skipped. The import option and the after-import note count recordings and pictures.
- API: `PUT /api/studio/decks/:id/cards/:cardId/image`; a card may only use its owner's own pictures, and never a recording as a picture.

**Tested**
- 206 unit tests: hand-built JPEG/PNG/WebP/GIF files carrying a secret in EXIF, XMP, IPTC, comments, text chunks and trailing data come out without it, segment order and scan data intact; orientation in both byte orders; type sniffing (HEIC, SVG, HTML refused); picture routes (owner, kind, removal); mismatched and oversized import files; the real Anki fixtures now include a picture (stored without its text chunk).
- 20 browser tests: a teacher adds a PNG to a word, it arrives as WebP without the secret and learners see it decoded; a JPEG made by Chromium with an EXIF place name and "rotate 90°" is uploaded raw, comes back without the place name and still displays rotated (20×40); the real Anki import brings 2 recordings and 1 picture.

### Cycle 12: Anki audio import, and real Anki exports (done)

**Research** (details in RESEARCH.md §6)
- Read Anki's package code: a protobuf `meta` gives the format version; the `media` list is JSON in old packages and zstd-compressed protobuf in new ones, where each media file is zstd-compressed as well.
- Built two packages with **Anki 26.09's own Python library** (one current format, one "support older Anki versions") to test against real output instead of only hand-made files.

**Found**
- **Every Anki package in the current format failed to import** ("This Anki deck is damaged") since cycle 5. Hand-made test files passed, but real ones (1) keep SQLite's WAL flag in the header, which an in-memory copy cannot open, and (2) declare name columns with Anki's private `unicase` collation, so SQLite cannot scan the `fields` table. Old-format packages were fine.

**Changed**
- **Reader fix**: the collection copy is marked as a rollback-journal file, and `COLLATE unicase` is rewritten to `NOCASE` in that private copy's schema before it is reopened read-only. Both real packages are now fixtures (`src/server/importers/fixtures/`, rebuilt with `scripts/make-anki-fixtures.py`).
- **Audio comes along**: notes with `[sound:…]` keep their recording. The preview still sends only the collection and the media list; after the teacher confirms, the browser uploads just the files the new cards use (zip batches of up to 20 MB / 400 files) to `POST /api/studio/import/audio`. The server unpacks zstd, checks each file's first bytes (MP3, M4A, OGG, WAV, WebM; 5 MB each), stores it, and answers with media ids that go on the cards. A card can only use its owner's uploads.
- **Upload space**: `MEDIA_QUOTA_MB` (default 500) per account; over it, the import answers 413 and says how much is already used. Housekeeping removes uploads no card uses after 24 hours (abandoned imports).
- Import screen: "Import the audio of N words" (on by default) with the number of files; the deck page then says how many recordings came along and how many were skipped. Manual and README updated.

**Tested**
- 193 unit tests: both real Anki packages (words, deck name, audio list, unused file left out), the website's two-step import with the real package over HTTP (stored WAV byte-identical to Anki's file), protobuf reader, unsafe media names, quota, owner checks, orphan cleanup.
- Browser test now imports the real Anki package: 3 words, 2 recordings uploaded in one batch, served as `audio/wav`; the word without audio has none.

**Next**: 6b (FSRS optimizer) once Node 24 is in place, or playing imported audio offline. (Cycle 13 took pictures first: they were stored but never shown.)

### Cycle 11: dependency security (done)

**Audit**
- `npm audit` found a moderate advisory in a **production** package: `@hono/node-server` 1.19.10 to 2.1.2 decode a static-file path twice in `serveStatic` (GHSA-rmxm-3fg6-px4f / CVE-2026-118663), so a double-encoded path can be routed as one path and served as another, skipping middleware on static prefixes. We serve the built site with `serveStatic`. Fixed in 2.1.3; the 2.x breaking changes (Node 18 dropped, Vercel adapter removed) do not touch us.
- The other four advisories are one dev-only chain: an old `esbuild` (≤ 0.24.2) inside `drizzle-kit` whose dev server could be read by other sites. We never run that dev server (drizzle-kit only generates migrations), and the only fix offered downgrades drizzle-kit. Accepted and noted in RESEARCH.md.

**Changed**
- `@hono/node-server` 1.19 → 2.1.11; in-range updates applied (`hono` 4.13.23, `react-router-dom`, `vitest`, types). `npm audit --omit=dev` now reports 0 vulnerabilities.
- CI: the `platform` job audits production dependencies (`npm audit --omit=dev --audit-level=moderate`) before testing.
- `.github/dependabot.yml`: weekly update PRs for `platform/` npm packages (minor and patch grouped into one production and one development PR) and for the GitHub Actions in CI. It takes effect once this reaches `main`.
- **Flaky check fixed** in `docker/smoke.sh`: checks written as `cmd | grep -q …` can fail under `pipefail` when grep stops reading early and the writer gets SIGPIPE; one restore check failed that way locally. All checks now match captured output.
- New browser test: hashed assets carry the one-year immutable cache header, and a double-encoded path (`/%2561ssets/…`) is not served as the file.

**Tested**
- 181 unit tests, 17 browser tests (desktop + phone), and the Docker smoke test 3 times in a row on the rebuilt image.

**Left for later**: major upgrades (`better-sqlite3` 13, Vite 8, TypeScript 7, `@vitejs/plugin-react` 6) each deserve their own change; Dependabot will propose them one by one.

### Cycle 10: Korean writing help and automatic romanization (done)

**Research**
- `es-hangul` 2.4 (Toss, MIT) has Revised Romanization with the official sound changes, and reads keys typed on an English layout as a Korean 2-set keyboard would (`rkqkd` → 가방). Its romanization agrees with **1,924 of the 2,000** hand-written readings in `data/plan` (96.2 %). The differences: -하다 verbs (`sijakada` by the rules vs. `sijakhada` in the list, both seen in textbooks), and a few real slips where it adds an ㄴ sound (`월요일` → `wollyoil`, `군인` → `gunnin`). Good as a starting point a teacher glances over; not good enough to overwrite readings silently.

**Changed**
- **Letter by letter**: a wrong or almost-right typed answer now shows the word with wrong, missing and extra letters marked (colour plus underline style, legend, and notes for screen readers), aligned by edit distance rather than by position, so one missing syllable no longer marks the rest of the word wrong. Korean notes look inside the block: “방 (you wrote 밤): final consonant ㅇ, not ㅁ”, “학 (you wrote 하): add the final consonant ㄱ”, with a note when ㅐ/ㅔ-type vowels that sound alike are swapped. Other scripts get the same view, plus “mind the accent” in strict mode. Spaces in Korean answers are shown but not graded, as before. (`src/core/script/diff.ts`, `ScriptAdapter.explain`.)
- **Keyboard still on English**: in Korean decks, Latin letters are read as 2-set keys; if that spells the word (or is one letter off), it counts and the feedback says “read as 가방: your keyboard was on English letters”. Romanization or other Latin text gets a hint to switch the keyboard or tap the tiles. A deck word that is itself in Latin letters (“TV”) is compared as typed.
- **Automatic romanization**: “N words have no romanization. Add it automatically” under the word list of Korean decks (new and edit), and an “Add romanization” option (on by default) in the import step when the file has no romanization for some words. Readings that would not fit a card (120 characters) are left empty.
- es-hangul is loaded on demand (a 7 KB gzip chunk): only Korean writing rounds and teachers using romanization download it.

**Tested**
- Unit: alignment, Hangul block notes (first consonant, vowel, final added/removed/changed, look-alike vowels), missing/extra/space handling, keyboard reading before and after the reader loads, Latin accents and missing spaces, nearest accepted answer, romanization and the card-text filler (tabs, notes, existing readings kept).
- 181 unit tests pass. Browser (2 new tests, 15 total): an extra syllable is marked and explained (axe clean); the right word typed on an English layout is accepted and explained; Latin junk gets the keyboard hint; a teacher fills romanization in one click and it is saved; the CSV import test now checks that romanization is added and exported.

**Next**: 5b (Anki audio import) or 6b (FSRS optimizer), whichever is ready first. (5b done in cycle 12.)

### Cycle 9: Docker image, compose file, admin command, backup and restore (done)

**Changed**
- **Bundled server**: `npm run build` now also bundles the server and its tools with esbuild into `dist/server/*.js` (`index`, `seed`, `importKorean`, `backup`, `restore`, `reset`, `admin`; npm packages stay external). `npm start` runs plain `node --enable-source-maps dist/server/index.js`, so production no longer compiles TypeScript in memory. The browser tests run against this bundle too.
- **App paths**: `src/server/paths.ts` finds the platform folder from the file's own location (works from `src/` and `dist/server/`, from any working folder; `APP_ROOT` overrides). Migrations, the built website and the Korean word list come from there instead of the current folder.
- **Admin command**: `npm run admin -- promote|demote|list` (`node dist/server/admin.js` in Docker). Only signed-up accounts can be admins, and the last admin cannot be demoted. A fresh install gets its first admin without the sample data.
- **Docker**: multi-stage `platform/Dockerfile` (build from the repository root for `data/plan`), runtime stage with production packages only (~90 MB compressed), user 1000, `VOLUME /data`, health check on `/api/ready`. `docker/entrypoint.sh` imports the Korean library on the very first start (`IMPORT_KOREAN`), or the sample data with `SEED_DEMO=true`. `compose.yaml`: port bound to 127.0.0.1, read-only root, no capabilities, `no-new-privileges`, tini, 15 s stop grace. A whitelist `.dockerignore` keeps the Korean app, local data and `.env` files out of the build.
- **Backups and restores**: backup files are now standalone (rollback journal, no `-wal`/`-shm`), and restore stages the copy next to the database, checks it, then swaps it in, so a backup restores from a read-only folder or mount. Media comes back from the `media` folder beside the backup file. Hints in the commands name the right command for where they run (`npm run …` or `node dist/server/…`). JSON logs when `pino-pretty` is not installed (production installs).
- **CI**: new `platform-docker` job: hadolint, `docker build`, `docker/smoke.sh`, `docker compose config`.
- **Docs**: README "Run with Docker" (first-start settings, admin, backups, restore, moving to a new machine); manual section "Run it on a server".

**Tested**
- `docker/smoke.sh` on the image: first start imports the library and turns healthy; site, OpenAPI and KR2K answer; sign-up, `admin promote`, backup with an uploaded file, restart without a second import, clean stop (exit 0, "stopped" logged), restore with the server stopped, and a move to a new volume from a read-only copy of the backups (account and upload come back, no first-start import over restored data).
- The documented `docker compose` backup, copy-out, stop, restore and start lines run as written. hadolint clean.
- 169 unit tests (new: admin command, app paths; backup and restore tests now also check standalone backup files and that a failed restore leaves nothing behind) and 13 browser tests pass, the browser tests now against the bundled server.

**Next**: cycle 10, Korean extras (automatic romanization, letter-level typing feedback).

### Cycle 8: browser tests in CI, with accessibility checks (done)

**Changed**
- Playwright (`@playwright/test` 1.63, pinned) with `e2e/`: the web server is the production build on a fresh, seeded database in a temporary folder (`e2e/server.ts`), started by Playwright and checked through `/api/ready`. Desktop Chrome for everything, Pixel 7 for tests tagged `@phone`.
- Every test fails on a console error, an uncaught exception or a CSP violation (auto fixture). Key pages also run axe-core (WCAG 2.1 A/AA; serious and critical problems fail).
- Specs: home (CSP and nosniff headers, code entry, library), deck by code and unknown code, manual and API reference (no horizontal overflow), health/ready; a guest practises a whole KR24 session answering right (the helper looks up each word's meaning), the outbox empties and My learning shows the deck; offline answers wait on the device and are sent on reconnect; a teacher signs up, pastes words, gets a code that a guest opens; CSV import with column mapping and the CSV download; a memory rule saved from the Rules tab.
- CI: new `platform-e2e` job installs Chromium and runs `npm run e2e`; the HTML report and traces are uploaded when it fails.
- **Accessibility fixes the tests found**: grey hint text (`slate-400`, 2.6:1) raised to `slate-500`; key hints (`kbd`) no longer faded to 60 %; brand bar note and badge no longer translucent white; the hidden file input has a label. Text on the teacher's brand color now switches to near-black when white would be unreadable (`textOn()` picks by WCAG contrast; `--color-on-brand`), for the top bar, primary buttons, choice chips and the listening button.

**Tested**
- 13 browser tests pass, and 27 of 27 with `--repeat-each=3` (no flakes). 166 unit tests pass (brand text color test added).

**Next**: cycle 9, Docker image, compose file and backup/restore docs.

### Cycle 7: OpenAPI 3.1 document and API reference (done)

**Changed**
- `server/http/openapi.ts`: every route described once (tag, summary, who may call it, query parameters, status codes). Request bodies are converted from the same zod schemas the server validates with (`z.toJSONSchema`, zod 4 built-in), so the document cannot drift from what is accepted. Cookie session as the security scheme; shared `Error` schema, `401` and `500` responses.
- `GET /api/openapi.json` (built once at start-up, cached 5 minutes).
- Inline request schemas moved from `app.ts` to `server/http/schemas.ts`; the answer schema gained field descriptions.
- `/docs/api` page: the reference rendered from the live document: sections per tag, collapsible endpoints with access badge, parameters and body-field tables (nested `cards[].term` one level), responses, and a download link for Postman/Insomnia/Bruno. Footer link "API"; Manual section "API".
- Dev dependency `@seriousme/openapi-schema-validator` (MIT, Ajv-based) for the test.

**Tested**
- 165 tests (4 new): the document lists exactly the routes the app registers (both directions, no duplicates), it validates as OpenAPI 3.1, every operation has a success response and the shared 500, request bodies match the zod schemas (required fields, enums, descriptions), and it is served as JSON.
- The first browser run caught a real bug the validator did not: operations had no `responses` (3.1 makes them optional), which crashed the page. Fixed, and the test now requires them.
- Headless Chromium on the production build: 38 endpoints render, the create-deck body table shows 40 rows with nested card fields, no overflow at 375 px, no console errors.

**Next**: cycle 8, Playwright end-to-end tests in CI.

### Cycle 6: per-deck memory target, leeches and paused words (done)

**Changed**
- Deck rules gained `memory.retention` (desired retention, 80 to 97 %, default 90 %) and `memory.leechLapses` (4 to 20, default 8). Answers are scheduled with the deck's retention; a teacher sets it under Rules → Memory.
- `core/srs.ts`: `becomesLeech` / `leechWarningAt` follow Anki: only forgetting a word that was in review is a lapse; the warning comes at the threshold and again every half threshold (8, 12, 16 …).
- `POST /api/progress` answers `leech: true` when that answer made the word a leech (never for a repeated outbox send).
- Paused words: new `paused_cards` table (migration `0003_paused_cards.sql`, cascades with the user and the card, follows a guest into their account). `GET/POST /api/me/paused`, `DELETE /api/me/paused/:cardId`. Paused words leave practice sessions (`GET /api/progress/:deckId` returns `paused`), due counts, the forecast and the trouble list on every skill; their memory is kept.
- Practice: an amber note when a word turns into a leech, with "Pause this word" / "Keep practicing it" (works offline-friendly: it says so if pausing fails). My learning: "Pause" on each slipping word and a "Paused words" list with "Bring back". The trouble list uses each deck's own leech threshold.
- Manual: memory rules in the rules table; paused words under My learning.

**Tested**
- 161 tests (9 new): rule defaults and clamping, retention ordering (97 % < 90 % < 80 % gap), deck retention used when saving, leech warning schedule, only review lapses count, one warning per answer (not on a resend, not while relearning), paused words out of due/forecast/trouble and back after resume, cross-deck refusal, guest merge, card deletion cascade, HTTP routes (guest can pause; resume needs the Origin check like every write).
- Headless Chromium on the production build: made every KR24 word an often-forgotten due word, answered "I don't know": the note named the word and its 8 lapses; paused it; My learning listed it under Paused words; Bring back emptied the list. Rules → Memory: set 95 %, saved, the deck stored `{ memory: { retention: 0.95 } }`. No page errors.

**Next**: cycle 7, OpenAPI spec and an API reference page.

### Cycle 5: import CSV, TSV and Anki decks; export CSV (done)

**Changed**
- `core/importers/table.ts`: every format becomes a table of text columns first. A mapping step guesses what each column holds from its name (Word/Front/Hangul/단어, Meaning/Back/뜻, Romanization, Example, Example translation, Tags …), from language names ("Korean, English, Hindi": the non-Latin one is the word) or, without names, from position and script. `tableToCards` builds cards within the server's limits, skips rows with no word or meaning (and lists them), shortens long fields, counts repeats, normalises part of speech (v., 명사, adj …) and turns Anki tags into topics. `guessLangFromText` picks the deck languages from the scripts.
- `core/importers/delimited.ts`: CSV/TSV/pipe files through Papa Parse, plus Anki's `#separator`, `#html`, `#columns`, `#tags column` headers, header-row detection, BOM removal. `core/importers/html.ts` cleans Anki HTML (`<br>` → "; ", entities, `[sound:]`, cloze, furigana).
- `server/importers/apkg.ts`: reads `.apkg`/`.colpkg` (schema 11 and 18, zstd `anki21b`), or just the collection, into one table per note type with the deck name as the title. Sizes are capped before unpacking; the database is opened read-only from memory with `trusted_schema=OFF`. `POST /api/studio/import/anki` (members, 30 previews an hour, 64 MB body limit) returns preview tables; nothing is stored.
- `core/importers/export.ts` + `GET /api/studio/decks/:id/export?format=csv|anki`: CSV with a BOM (opens in Excel) and formula injection disarmed, or Anki's plain-text format with headers and topics as tags. Both read back in with every column recognised.
- New deck page: **Import a file** (CSV, TSV, TXT, APKG). The browser decodes text (UTF-8, UTF-16, EUC-KR), unzips Anki packages and uploads only the collection. "What each column holds" with a select per column, note-type picker, five-card preview, skipped/shortened/duplicate counts. Title and languages are filled in from the file. Over 2,000 words → several decks "Title (1 of N)". Deck editor: **Download CSV** / **Download for Anki**.
- A deck now holds up to 2,000 cards (was 500); JSON body limit 4 MB; Node >= 22.15 for built-in zstd.
- Manual: "Import and export" section. RESEARCH.md: Anki schema notes, library choices, CSV injection.

**Tested**
- 152 tests (30 new): HTML cleaning, header guesses, mapping by names/languages/position/script, hints, conversion limits, CSV quotes and line breaks, pipe/tab detection, Anki headers, BOM, refusal messages, CSV and Anki round trips (including `=SUM` and `-아요`), schema 11 and 18 packages, stub preference, media flag, damaged files, HTTP: members only, CSRF on body without content type, 2,000-card deck created and exported, owner only.
- Headless Chromium on the production build: CSV with English/Korean/Hindi columns (languages ko/en/hi and mapping guessed, 4 of 5 rows ready, deck created, CSV download works); a schema-18 `.apkg` with two note types and audio (title "TOPIK I Core", tags → topics, examples kept, audio note shown); a 2,500-row TSV → "Create 2 decks", two decks created; a broken `.apkg` and an `.xlsx` show friendly errors. No console errors; no horizontal overflow at 375 px.

**Next**: cycle 6, per-deck desired retention and leech handling.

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
