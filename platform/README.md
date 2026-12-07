# Vocab Platform (local-first prototype)

A practice site where many teachers make word decks in any language, share them with a **4-character code**, and students practice **words, reading, listening and writing**. Everything runs on your own computer: a SQLite file and a local folder. No cloud account needed.

The Korean app in the repository root is not touched. This is a separate app in `platform/`.

## Run it

You need **Node.js 22 or newer** (`node -v`).

```bash
cd platform
npm install
npm run seed      # sample decks and accounts (safe to run again)
npm run dev       # API on :8787 + website on :5173
```

Open **http://localhost:5173**. (The offline service worker is only built into production builds: try it with `npm run build && npm start` on http://localhost:8787.)

| Sample | |
|---|---|
| Accounts | `demo` / `demo1234` (admin), `ravi` / `ravi1234` |
| Decks | `KR24` Korean (Hindi + English), `ES25` Spanish (strict writing), `HN26` Hindi (hints off), `JP27` Japanese (by ravi) |
| Korean library | `KR2K` all 2,000 Korean words (Hindi + English, two example sentences each), plus 29 topic decks `KD23`…`KD2P` and `KC23`…`KC2B` on http://localhost:5173/@korean |
| Creator pages | http://localhost:5173/@demo, http://ravi.localhost:5173 |

Other commands:

```bash
npm test          # all tests (Vitest)
npm run check     # type check + tests
npm run e2e       # browser tests: production build, fresh seeded database, Chromium (+ accessibility checks)
npm run e2e:install  # once: download Chromium for Playwright
npm run reset     # delete the local database and uploads (backups are kept)
npm run import:korean   # (re)import the 2,000-word Korean list from ../data/plan; progress is kept
npm run build && npm start   # one process on http://localhost:8787, like production (plain node, bundled server)
npm run size      # after a build: first-load JavaScript and CSS against the performance budget (CI runs it)
npm run perf      # with npm start running: first visit on a throttled phone (Slow 4G, 4x CPU)
npm run admin -- promote <username>   # make an account an admin (also: demote, list)
npm run admin -- reset-link <username>   # one-time link for someone who forgot their password
npm run backup    # copy the database and uploads to .data/backups (safe while running)
npm run backup -- --list
npm run restore -- .data/backups/vocab-<time>.db   # stop the server first
```

Health checks: `GET /api/health` (the process answers, with the version) and `GET /api/ready` (the database answers too; 503 if not). With `METRICS_TOKEN` set, `GET /metrics` serves Prometheus metrics to callers sending it as a Bearer token (see Monitoring under Run with Docker).

If `npm install` fails on `better-sqlite3`, install build tools once: `sudo apt install build-essential python3`, then run `npm install` again.

## Run with Docker

One image holds the API, the website and the Korean library. All data (database, uploads, backups) is in the `vocab-data` volume, so the container can be rebuilt or replaced at any time.

```bash
cd platform
docker compose up -d --build     # http://localhost:8787
docker compose logs -f           # JSON logs
docker compose down              # stop; the volume is kept (down -v deletes it)
```

The first start creates the database and imports the Korean library. Then sign up on the site and make yourself the admin:

```bash
docker compose exec app node dist/server/admin.js promote <your username>
```

| First-start setting | Default | What it does |
|---|---|---|
| `IMPORT_KOREAN` | `true` | Add the Korean 2000 library on the first start |
| `SEED_DEMO` | `false` | Add the sample accounts and decks instead (`demo`/`demo1234` is an admin: only for trying it out) |
| `VOCAB_PORT` | `8787` | Port on this computer (compose only) |

`PUBLIC_URL`, `BASE_DOMAIN`, `TRUST_PROXY`, `LOG_LEVEL`, `BACKUP_KEEP` and `METRICS_TOKEN` pass through to the app (see Settings); set them in the shell or in `platform/.env`.

**Monitoring (optional)**

```bash
echo "METRICS_TOKEN=$(openssl rand -hex 24)" >> .env
docker compose --profile monitoring up -d     # Prometheus on http://localhost:9090
```

Prometheus scrapes `/metrics` every 30 s with the token and evaluates `docker/monitoring/alerts.yml`: site down, more than 2 % server errors, slow API (p95 over 0.5 s), no backup in 2 days, housekeeping stuck, a burst of failed sign-ins, a busy event loop. The rules have tests (`promtool test rules docker/monitoring/alerts.test.yml`, run in CI). On a fresh install the backup alert fires after an hour until backups are scheduled, which is the point. Add an Alertmanager to get e-mail or chat messages; Grafana can read the same Prometheus.

**Backups and restores**

```bash
docker compose exec app node dist/server/backup.js           # safe while running
docker compose exec app node dist/server/backup.js --list
docker compose cp app:/data/backups ./vocab-backups          # keep a copy off the server

docker compose stop app                                      # restore needs the server stopped
docker compose run --rm app node dist/server/restore.js /data/backups/vocab-<time>.db
docker compose start app
```

On a new machine, restore straight from the copied folder before the first start (uploads come back from its `media` folder too):

```bash
docker compose run --rm -v "$PWD/vocab-backups:/restore:ro" app node dist/server/restore.js /restore/vocab-<time>.db
docker compose up -d
```

**How the image is built**: a build stage installs everything, bundles the server with esbuild into `dist/server/*.js` and builds the website; the runtime stage keeps only production packages, the bundles and the migrations (about 90 MB compressed). It runs as user 1000 with a read-only root file system, no Linux capabilities and `no-new-privileges`; tini is PID 1, and SIGTERM finishes open requests and folds the WAL back before exit. The port is bound to `127.0.0.1`; for a public site put Caddy or nginx in front for https. The image is built from the repository root (`docker build -f platform/Dockerfile .`) because the word list lives in `../data/plan`. `platform/docker/smoke.sh` tests an image the way CI does: first start, health check, sign-up, admin, backup, restart, clean stop and restore.

## Try the whole flow (about 5 minutes)

1. **Create a deck.** Sign in (or create an account) → **Studio** → **New deck** → pick languages → **Fill a sample** → **Create deck and get a code**. You see a code like `YPRG`.
   Or press **Import a file** and pick a CSV/TSV from a spreadsheet or an Anki `.apkg`: check the column guesses, then create (long lists become several decks).
2. **Teacher rules.** Open the **Rules** tab. Turn Listening off, set Writing to *Strict typing*, choose *Show options at once*. **Save rules**. Items you changed get a “changed” tag.
3. **Branding.** **Branding** tab: title, note, badge, color, logo. Save, then open the deck: the top bar uses them.
4. **Practice as a student.** Open a private window (so you are a guest), go to `http://localhost:5173/YPRG` (your code). Try each mode:
   - **Words:** new words are shown first; then think of the meaning, press *I know it*, pick. Sometimes the answer is missing: pick *Not in the list*.
   - **Reading:** read the word, tap for the reading hint, reveal the meaning. Repeats show the example sentence.
   - **Listening:** word, pause, sentence. Use the speed and pause sliders. On a device without a voice for the language you see the reading aid instead.
   - **Writing:** type the word or tap the letter tiles (Guided), or type it exactly (Strict).
   At the end: the missed-word drill, a summary and a next-step suggestion.
5. **Report.** On a deck page press **⚑ Report this deck** (works as a guest). Three reports from different people flag a deck.
6. **Moderate.** Sign in as `demo` → **Reports** → Keep / Mark under review / Hide. A hidden deck's code says “not found”.
7. **Read the manual** at http://localhost:5173/docs.

## Folder layout

```
platform/
  drizzle/                    SQL migrations (applied automatically on start)
  src/
    core/                     pure logic, no database or browser APIs
      code.ts                 4-character codes: alphabet, normalize, unique generation
      rules.ts                default rules, teacher overrides, validation
      tenant.ts               creator slugs, /@slug and slug.localhost routing
      script/                 how each writing system compares answers and makes tiles
      quiz/                   wrong-option picking, "Not in the list", grading (from the Korean app's PR #2)
      session.ts              one practice session: order, repetitions, missed drill, summary
      srs.ts                  FSRS spaced repetition (ts-fsrs) as plain JSON
      cardText.ts             "term | meaning | ..." word lists
      types.ts                Deck, Card, Creator, User, Report ...
    server/
      ports.ts                the interfaces (swap points)
      container.ts            the one file that picks adapters
      adapters/sqlite/        schema.ts (Drizzle), db.ts, stores.ts
      adapters/local.ts       local media folder, mock Google
      services/               auth, decks, moderation, progress
      http/app.ts             Hono routes (/api/*, /media/*)
      seed.ts, reset.ts
    web/                      React website (Vite + Tailwind)
      pages/                  Home, Deck, Practice, Creator, Login, Studio, NewDeck, EditDeck, Admin, Docs
      practice/               the four rounds, speech, shared parts
  .data/                      created on first run: vocab.db + media/ (git-ignored)
```

## Interfaces for scaling later

Services and routes only use these (in `src/server/ports.ts`). Each has a local version today:

| Interface | Local version | Production idea |
|---|---|---|
| `DeckStore`, `CreatorStore`, `UserStore`, `ProgressStore`, `ReportStore` | SQLite via Drizzle | Postgres / Supabase |
| `MediaStore` | files in `.data/media` | S3, Cloudflare R2, Supabase Storage |
| `AuthService` | guests, scrypt passwords, sessions in SQLite | same service on Postgres, or a hosted auth |
| `GoogleProvider` | pretend Google page | real Google OAuth (a new adapter, then `GOOGLE_PROVIDER=google`) |
| `ModerationService` | report counts → flagged / hidden | same, plus admin tools |
| `RateLimiter` | SQLite sliding window | Redis when there is more than one server |

To switch, write the new adapter and change `src/server/container.ts`. Nothing in `core/`, `services/`, `http/` or `web/` changes.

Every deck row has `creator_id`, `code` (unique), `source_lang`, `target_lang`, `alt_lang`, `script_meta`, `ruleset` (only the changed rules), `branding`, `visibility` and `moderation_status`. Ids are UUIDs.

## Settings

All optional. Copy `.env.example` to `.env` to change them. They are checked when the server starts, and a bad value stops it with a message that names the setting.

| Setting | Default | What it does |
|---|---|---|
| `DATA_DIR` | `.data` | Database, uploads and backups |
| `API_PORT`, `WEB_PORT`, `HOST` | `8787`, `5173`, `0.0.0.0` | Where the API and dev site listen |
| `BASE_DOMAIN` | `localhost` | Creator subdomains (`ravi.localhost`) |
| `PUBLIC_URL` | (none) | Public https address; turns on Secure cookies and HSTS |
| `LOG_LEVEL`, `LOG_FORMAT` | `info`, `pretty` (json in production) | Structured logs with a request id on every line |
| `TRUST_PROXY` | `false` | Read the client address from `X-Forwarded-For` (only behind your own proxy) |
| `BACKUP_DIR`, `BACKUP_KEEP` | `.data/backups`, `14` | Where `npm run backup` writes, and how many copies it keeps |
| `HOUSEKEEPING_MINUTES` | `60` | How often expired sessions and old rate-limit rows are pruned |
| `METRICS_TOKEN` | (none) | Turns on Prometheus metrics at `/metrics` for callers sending it as a Bearer token (16+ characters) |
| `MEDIA_QUOTA_MB` | `500` | Upload space per account (audio imported from Anki counts towards it) |
| `GOOGLE_PROVIDER` | `mock` | Pretend-Google page locally |

## API

Every route is described in an OpenAPI 3.1 document at `/api/openapi.json` (import it into Postman, Insomnia or Bruno) and rendered at http://localhost:5173/docs/api. Request bodies come from the same zod schemas the server validates with, and a test fails if a route is added without being described.

## Production readiness

- **Security headers** on every response: a Content Security Policy (only our own scripts), `X-Frame-Options`, `nosniff`, a referrer policy, and HSTS when served over https.
- **CSRF check**: form posts must come from our own pages (Origin check).
- **Body limits**: 4 MB for JSON, 6 MB for uploads, 64 MB for Anki collections (413 otherwise).
- **Untrusted imports**: Anki collections are opened read-only from memory with `trusted_schema=OFF`; zip and zstd sizes are capped before anything is unpacked. CSV exports disarm spreadsheet formulas.
- **Request ids**: every response has `X-Request-Id`; the same id is on the log line, and on the error body of a 500, so a user's report can be matched to the log.
- **Rate limits** use the real socket address; `X-Forwarded-For` only counts with `TRUST_PROXY=true`.
- **SQLite tuned for a server**: WAL, `synchronous=NORMAL`, `busy_timeout=5000`, foreign keys on; the WAL is folded back on shutdown and by housekeeping.
- **Answers never get lost**: each answer is saved in the browser first and sent from an outbox with retries; an idempotency key makes a repeated send harmless.
- **Installable and offline**: a Workbox service worker (vite-plugin-pwa) keeps the site on the device; "Save for offline" keeps a deck's words, progress, recordings and pictures. Updates wait for the learner's click. `sw.js`, the manifest and `index.html` are served with `Cache-Control: no-cache` so updates arrive.
- **Uploads**: typed by their bytes, never by name or the browser's claim; pictures lose EXIF/XMP (GPS, camera) on the server, keeping only orientation.
- **Fast first visit on phones**: pages other than home, deck and practice load on demand, the practice code loads while the deck page is read, scripts are brotli-compressed at build time, the page carries the site settings, and a deck link fetches the deck while the scripts load. First-load JavaScript is 82 KB brotli (was 143 KB gzip, the whole site in one file); on Slow 4G with a 4x slower CPU the home page shows in about 1.3 s (was 1.7 s). A size budget in CI keeps it there.
- **Account security**: new passwords are checked against the most common passwords and the username, name and site name (NIST SP 800-63B, no composition rules); changing the password needs the current one and signs out every other device; the account page lists signed-in devices by a coarse label and can sign them out.
- **Monitoring**: Prometheus metrics at `/metrics` behind a token (requests by route pattern and status with durations, answers, sign-ins, accounts, storage, last backup and housekeeping, Node process), an optional Prometheus in `compose.yaml` with seven tested alert rules.
- **Phones first**: no page scrolls sideways at 375 px, a Menu button holds the header links, and every control is at least 44 px to tap (24 px on the laptop layout, WCAG 2.2); a browser test checks every page at both widths, and axe runs its WCAG 2.2 AA rules in every browser test.
- **Forgotten passwords**: an admin makes a one-time link (Admin page, or `npm run admin -- reset-link`) and hands it over; the learner chooses a new password, every device is signed out. The secret travels after `#`, is stored only as a hash, works once within 24 hours (OWASP Forgot Password Cheat Sheet).
- **Your data**: every learner (guests too) can download everything stored about them as one JSON file (`GET /api/me/export`) and delete their account with all it owns (`DELETE /api/me`, confirmed with the account name and password, in one transaction). On shared devices, answers still waiting to be sent belong to the account that gave them and are never sent under another.
- **Graceful shutdown**: on Ctrl+C or SIGTERM the server finishes open requests, then closes the database.
- **Backups**: SQLite's online backup API makes a consistent copy while the server runs; uploads are copied incrementally. `restore` checks the file's integrity first, refuses while the server runs, and keeps the previous database.
- **Dependencies**: CI fails on any known advisory in a production package (`npm audit --omit=dev`); Dependabot proposes updates weekly.
- **Container**: non-root, read-only root file system, no capabilities, health check on `/api/ready`, data in one volume; CI lints the Dockerfile (hadolint), builds the image and runs `docker/smoke.sh` on it.

## Not done yet (next steps)

- Real Google OAuth provider (the routes, state check and account linking are in place)
- Postgres/Supabase adapters for the stores
- Admin view of already hidden decks (today the owner sees them in Studio)
- Custom domains for creators (subdomains work)
