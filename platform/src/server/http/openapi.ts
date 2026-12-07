/**
 * The API described as OpenAPI 3.1, served at /api/openapi.json.
 *
 * Request bodies come straight from the zod schemas the server validates
 * with (zod 4 converts them to JSON Schema), so the document cannot drift
 * from what the server accepts. A test checks that every route the app
 * registers is listed here and the other way round.
 */
import { z } from 'zod';
import { createDeckSchema, updateDeckSchema, brandingSchema } from '../services/decks';
import { answerSchema, pauseSchema } from '../services/progress';
import { settingsSchema } from '../services/dashboard';
import { deleteAccountSchema, EXPORTS_PER_HOUR } from '../services/account';
import { cardMediaSchema, cardTextSchema, credentialsSchema, passwordChangeSchema, renameSchema, reportSchema, resetCheckSchema, resetLinkSchema, resetPasswordSchema, statusSchema } from './schemas';
import { RESET_LINK_HOURS } from '../services/recovery';

/** Who may call a route. */
export type Access = 'anyone' | 'learner' | 'member' | 'admin';

export interface RouteDoc {
  method: 'get' | 'post' | 'put' | 'patch' | 'delete';
  /** Hono-style path, e.g. /api/studio/decks/:id */
  path: string;
  tag: string;
  summary: string;
  description?: string;
  access: Access;
  /** A zod schema for a JSON body, or a raw body with its content type. */
  body?: z.ZodType | { contentType: string; description: string };
  query?: { name: string; description: string; required?: boolean; schema: Record<string, unknown> }[];
  /** Status code → what it means. 200 is assumed when not listed. */
  responses?: Record<number, string>;
}

const json = (s: z.ZodType) => s;
const creatorSchema = z.object({ displayName: z.string().min(1).max(60).optional(), branding: brandingSchema.optional() });

export const ROUTES: RouteDoc[] = [
  // System
  { method: 'get', path: '/api/health', tag: 'System', summary: 'Liveness: the process answers', access: 'anyone' },
  { method: 'get', path: '/api/ready', tag: 'System', summary: 'Readiness: the database answers too', access: 'anyone', responses: { 503: 'The database is not reachable.' } },
  { method: 'get', path: '/api/config', tag: 'System', summary: 'Settings the website needs (base domain, sign-in provider, creator subdomain)', access: 'anyone' },
  { method: 'get', path: '/api/openapi.json', tag: 'System', summary: 'This document', access: 'anyone' },
  {
    method: 'get',
    path: '/metrics',
    tag: 'System',
    summary: 'Prometheus metrics for the operator',
    description:
      'Prometheus text format: requests by route pattern and status with durations, answers by skill, account events, accounts, sessions, decks, words, open reports, database and upload sizes, last backup and housekeeping times, and Node process metrics. Only when the server has METRICS_TOKEN set, for callers sending `Authorization: Bearer <token>`; no session is used.',
    access: 'anyone',
    responses: { 401: 'The Bearer token is missing or wrong.', 404: 'Metrics are off (METRICS_TOKEN is not set).' },
  },

  // Accounts
  { method: 'get', path: '/api/me', tag: 'Accounts', summary: 'The signed-in user and their creator page, or nulls', access: 'anyone' },
  {
    method: 'patch',
    path: '/api/me',
    tag: 'Accounts',
    summary: 'Change the name shown for this account',
    access: 'member',
    body: json(renameSchema),
    responses: { 400: 'Names are 1 to 60 characters.' },
  },
  {
    method: 'post',
    path: '/api/me/password',
    tag: 'Accounts',
    summary: 'Change the password; every other browser is signed out',
    description:
      'Needs the current password. New passwords of at least 8 characters are checked against the most common passwords and against the username, the name and the site name (NIST SP 800-63B). Every session of the account ends; this browser gets a new session cookie. Returns how many other browsers were signed out.',
    access: 'member',
    body: json(passwordChangeSchema),
    responses: { 400: 'The new password is refused (the reason is in `error`), or the account signs in with Google.', 401: 'The current password is not right.', 429: '10 tries per 15 minutes.' },
  },
  {
    method: 'get',
    path: '/api/me/sessions',
    tag: 'Accounts',
    summary: 'Browsers signed in to this account, this one first',
    description: 'Each has an id, a coarse device label such as “Chrome on Android” (the full User-Agent is not stored), when it signed in and when it expires.',
    access: 'member',
  },
  { method: 'delete', path: '/api/me/sessions', tag: 'Accounts', summary: 'Sign every other browser out', description: 'Returns how many were signed out.', access: 'member' },
  {
    method: 'delete',
    path: '/api/me/sessions/:id',
    tag: 'Accounts',
    summary: 'Sign one other browser out',
    access: 'member',
    responses: { 404: 'No such session on this account (this browser itself signs out with POST /api/auth/logout).' },
  },
  {
    method: 'get',
    path: '/api/me/export',
    tag: 'Accounts',
    summary: 'Download everything stored about this account, as one JSON file',
    description:
      'The account (without its password hash), settings, creator page, decks with every word, memory state per word and skill, every answer, paused words, reports filed and uploads (their URLs). Sent as an attachment and never cached.',
    access: 'learner',
    responses: { 401: 'This browser has no account or guest session.', 429: `${EXPORTS_PER_HOUR} downloads an hour per account.` },
  },
  {
    method: 'delete',
    path: '/api/me',
    tag: 'Accounts',
    summary: 'Delete this account and everything it owns, and sign out',
    description:
      'Removes the creator page, its decks and words, progress, answers, paused words, settings, sessions and uploads nothing else uses. Reports the account filed stay for moderators without its id. Confirm with the account’s name and, for accounts with a password, the password.',
    access: 'learner',
    body: json(deleteAccountSchema),
    responses: {
      400: 'The confirmation does not match.',
      401: 'Wrong password, or no session.',
      403: 'The only admin cannot delete their account.',
      429: 'Too many tries; wait a few minutes.',
    },
  },
  { method: 'post', path: '/api/auth/guest', tag: 'Accounts', summary: 'Start a guest session (practice without an account)', access: 'anyone' },
  {
    method: 'post',
    path: '/api/auth/register',
    tag: 'Accounts',
    summary: 'Create an account; a guest’s progress moves into it',
    access: 'anyone',
    body: json(credentialsSchema),
    responses: {
      400: 'Invalid username, or a password that is too short, too common or built from the username, the name or the site (the reason is in `error`).',
      409: 'That username is taken.',
      429: '20 sign-ups an hour per address.',
    },
  },
  {
    method: 'post',
    path: '/api/auth/login',
    tag: 'Accounts',
    summary: 'Sign in; a guest’s progress moves into the account',
    access: 'anyone',
    body: json(credentialsSchema),
    responses: { 401: 'Wrong username or password.', 429: '30 tries per 15 minutes per address.' },
  },
  { method: 'post', path: '/api/auth/logout', tag: 'Accounts', summary: 'End the session', access: 'anyone' },
  {
    method: 'post',
    path: '/api/auth/reset/check',
    tag: 'Accounts',
    summary: 'Whose password reset link this is',
    description: 'Returns the username, the display name and when the link expires. Every unusable link (unknown, used or expired) gets the same 410 answer.',
    access: 'anyone',
    body: json(resetCheckSchema),
    responses: { 410: 'The link has expired or was already used.', 429: '30 tries per 15 minutes per address (shared with the next call).' },
  },
  {
    method: 'post',
    path: '/api/auth/reset',
    tag: 'Accounts',
    summary: 'Set a new password with a reset link; every device is signed out',
    description:
      'The link works once. The new password follows the sign-up rules. Every session of the account ends and nobody is signed in: sign in with the new password afterwards. Returns the username and how many sessions ended.',
    access: 'anyone',
    body: json(resetPasswordSchema),
    responses: { 400: 'The new password is refused (the reason is in `error`).', 410: 'The link has expired or was already used.', 429: '30 tries per 15 minutes per address.' },
  },
  {
    method: 'get',
    path: '/api/auth/google/start',
    tag: 'Accounts',
    summary: 'Begin Google sign-in (redirect)',
    access: 'anyone',
    query: [{ name: 'next', description: 'Page to return to, a path on this site.', schema: { type: 'string' } }],
    responses: { 302: 'Redirect to the provider.' },
  },
  { method: 'get', path: '/api/auth/google/callback', tag: 'Accounts', summary: 'Google sign-in return address', access: 'anyone', responses: { 302: 'Redirect into the site.' } },
  { method: 'get', path: '/api/auth/google/mock', tag: 'Accounts', summary: 'Pretend-Google page (local testing only)', access: 'anyone', responses: { 404: 'A real provider is configured.' } },
  {
    method: 'post',
    path: '/api/auth/google/mock',
    tag: 'Accounts',
    summary: 'Pretend-Google form post (local testing only)',
    access: 'anyone',
    body: { contentType: 'application/x-www-form-urlencoded', description: 'state, email, name' },
    responses: { 302: 'Redirect into the site.' },
  },

  // Practice
  {
    method: 'get',
    path: '/api/decks/code/:code',
    tag: 'Practice',
    summary: 'A deck by its 4-character code: rules, branding and active cards',
    description: 'Codes are case-insensitive and never use 0, O, 1, I or L. Sent with an ETag.',
    access: 'anyone',
    responses: { 400: 'Not a valid code.', 404: 'No deck has this code (or it is hidden).' },
  },
  { method: 'get', path: '/api/creators/:slug', tag: 'Practice', summary: 'A creator page: branding and public decks', access: 'anyone', responses: { 404: 'No such creator.' } },
  {
    method: 'get',
    path: '/api/progress/:deckId',
    tag: 'Practice',
    summary: 'This learner’s memory state per card for one skill, deck stats and paused words',
    description: 'Starts a guest session when there is none.',
    access: 'learner',
    query: [{ name: 'skill', description: 'Practice skill.', required: true, schema: { type: 'string', enum: ['vocab', 'reading', 'listening', 'writing'] } }],
  },
  {
    method: 'post',
    path: '/api/progress',
    tag: 'Practice',
    summary: 'Save one answer and reschedule the card (FSRS)',
    description:
      'Returns the new memory state, `duplicate` when the clientId was already stored, and `leech` when this answer made the word one that keeps slipping. The deck’s desired retention is used.',
    access: 'learner',
    body: json(answerSchema),
    responses: { 400: 'Invalid answer.', 404: 'The card is not in that deck.', 409: 'The answer names another account than the one signed in (`code: other-account`); nothing was stored.' },
  },
  {
    method: 'post',
    path: '/api/reports',
    tag: 'Practice',
    summary: 'Report a deck or card',
    description: 'Three reports from different people flag the target for review.',
    access: 'learner',
    body: json(reportSchema),
    responses: { 404: 'Nothing to report here.', 429: 'Too many reports.' },
  },

  // My learning
  {
    method: 'get',
    path: '/api/me/dashboard',
    tag: 'My learning',
    summary: 'Due reviews across decks, streak, goal, forecast, memory stages, activity and trouble words',
    access: 'anyone',
    query: [{ name: 'tz', description: 'The browser’s getTimezoneOffset() in minutes (India: -330). Study days end at 4 a.m. local time.', schema: { type: 'integer' } }],
  },
  { method: 'get', path: '/api/me/settings', tag: 'My learning', summary: 'The learner’s settings', access: 'learner' },
  { method: 'patch', path: '/api/me/settings', tag: 'My learning', summary: 'Change the daily goal', access: 'learner', body: json(settingsSchema) },
  { method: 'get', path: '/api/me/paused', tag: 'My learning', summary: 'Words this learner paused, with term and deck', access: 'anyone' },
  {
    method: 'post',
    path: '/api/me/paused',
    tag: 'My learning',
    summary: 'Pause a word: out of practice and due counts on every skill',
    access: 'learner',
    body: json(pauseSchema),
    responses: { 404: 'The card is not in that deck.' },
  },
  { method: 'delete', path: '/api/me/paused/:cardId', tag: 'My learning', summary: 'Bring a paused word back', access: 'anyone' },

  // Studio
  { method: 'get', path: '/api/studio/decks', tag: 'Studio', summary: 'Your creator page and decks with card counts', access: 'member' },
  {
    method: 'post',
    path: '/api/studio/decks',
    tag: 'Studio',
    summary: 'Create a deck and get its code',
    description: 'Send cards as `cardText` (one per line) or as `cards` (up to 2,000). 10 decks an hour per account and per address.',
    access: 'member',
    body: json(createDeckSchema),
    responses: { 201: 'Created.', 400: 'Invalid deck or cards.', 429: 'Too many decks this hour.' },
  },
  { method: 'get', path: '/api/studio/decks/:id', tag: 'Studio', summary: 'Everything the deck editor needs', access: 'member', responses: { 403: 'Not your deck.', 404: 'No such deck.' } },
  {
    method: 'patch',
    path: '/api/studio/decks/:id',
    tag: 'Studio',
    summary: 'Change settings, rules or branding',
    access: 'member',
    body: json(updateDeckSchema),
    responses: { 403: 'Not your deck.' },
  },
  { method: 'delete', path: '/api/studio/decks/:id', tag: 'Studio', summary: 'Delete a deck and its cards', access: 'member', responses: { 403: 'Not your deck.' } },
  {
    method: 'put',
    path: '/api/studio/decks/:id/cards',
    tag: 'Studio',
    summary: 'Replace the cards from one-card-per-line text',
    description: 'Cards whose term did not change keep their id, so learner progress and recordings survive.',
    access: 'member',
    body: json(cardTextSchema),
  },
  { method: 'put', path: '/api/studio/decks/:id/cards/:cardId/audio', tag: 'Studio', summary: 'Attach or remove a recording', access: 'member', body: json(cardMediaSchema) },
  {
    method: 'put',
    path: '/api/studio/decks/:id/cards/:cardId/image',
    tag: 'Studio',
    summary: 'Attach or remove a picture',
    description: 'The picture shows next to the meaning during practice. The media id must be a picture you uploaded.',
    access: 'member',
    body: json(cardMediaSchema),
  },
  {
    method: 'get',
    path: '/api/studio/decks/:id/export',
    tag: 'Studio',
    summary: 'Download the cards as CSV or Anki text',
    access: 'member',
    query: [{ name: 'format', description: 'csv (spreadsheets) or anki (File → Import in Anki).', schema: { type: 'string', enum: ['csv', 'anki'], default: 'csv' } }],
    responses: { 200: 'The file, as an attachment.', 400: 'Unknown format.' },
  },
  {
    method: 'post',
    path: '/api/studio/import/anki',
    tag: 'Studio',
    summary: 'Preview an Anki package or collection',
    description:
      'Send the .apkg/.colpkg, or a zip of its collection, `meta` and `media` index, or just the collection, as the raw body. Returns one table per note type, the audio file and picture each field refers to (`sounds`, `pictures`), and where those files sit in the package (`media`); nothing is stored. 30 previews an hour.',
    access: 'member',
    query: [{ name: 'media', description: '1 when the package had audio or pictures.', schema: { type: 'string', enum: ['1'] } }],
    body: { contentType: 'application/octet-stream', description: 'The package or collection bytes (up to 64 MB).' },
    responses: { 400: 'Not a readable Anki deck.', 413: 'Over 64 MB.', 429: 'Too many imports.' },
  },
  {
    method: 'post',
    path: '/api/studio/import/media',
    tag: 'Studio',
    summary: 'Store a batch of audio files and pictures for imported words',
    description:
      'A zip whose entries are named as the deck refers to them (`meokda.mp3`, `school.jpg`); entries may be zstd-compressed as in new Anki packages. The format is read from the bytes and must match the name’s kind: audio (MP3, M4A, Ogg, WAV, WebM; 5 MB each) or pictures (PNG, JPEG, WebP, GIF; 2 MB each, location and camera data removed). Returns `stored` (file name → media id, for `audioMediaId` or `imageMediaId` on new cards) and `skipped` with reasons. Counts against the account media quota (`MEDIA_QUOTA_MB`). 120 batches an hour.',
    access: 'member',
    body: { contentType: 'application/zip', description: 'Up to 1,000 files and 32 MB per batch.' },
    responses: { 400: 'Not a readable zip, or too many files.', 413: 'Over 32 MB, or over the media quota.', 429: 'Too many batches.' },
  },
  { method: 'patch', path: '/api/studio/creator', tag: 'Studio', summary: 'Change your display name or page branding', access: 'member', body: json(creatorSchema) },
  {
    method: 'post',
    path: '/api/media',
    tag: 'Studio',
    summary: 'Upload a recording, picture or logo',
    description:
      'Audio (MP3, M4A, Ogg, WebM, WAV; 5 MB) or a picture (PNG, JPEG, WebP, GIF; 2 MB). The type is read from the file itself; pictures lose their location and camera data. 60 uploads an hour.',
    access: 'member',
    body: { contentType: 'multipart/form-data', description: 'A `file` field.' },
    responses: { 201: 'Stored; returns its id and URL.', 400: 'Not an allowed file.', 413: 'Over 5 MB.' },
  },
  { method: 'get', path: '/media/:id', tag: 'Studio', summary: 'A stored file (cached for a year)', access: 'anyone', responses: { 404: 'No such file.' } },

  // Moderation
  { method: 'get', path: '/api/admin/reports', tag: 'Moderation', summary: 'Open reports, most reported first', access: 'admin' },
  { method: 'post', path: '/api/admin/status', tag: 'Moderation', summary: 'Keep, flag or hide a deck or card', access: 'admin', body: json(statusSchema) },
  {
    method: 'post',
    path: '/api/admin/reset-links',
    tag: 'Moderation',
    summary: 'Make a one-time link for someone who forgot their password',
    description: `The link works once, within ${RESET_LINK_HOURS} hours; making another retires the older one. Returns \`path\` (/reset-password#secret) and, when PUBLIC_URL is set, the full \`url\`. Hand it over yourself. Only the secret's SHA-256 is stored.`,
    access: 'admin',
    body: json(resetLinkSchema),
    responses: { 400: 'The account signs in with Google.', 404: 'No account has that username.', 429: '30 links per hour per admin.' },
  },
];

const ACCESS_TEXT: Record<Access, string> = {
  anyone: 'No session needed.',
  learner: 'Uses the session; a guest session is started when there is none.',
  member: 'Needs a signed-in account (401 otherwise).',
  admin: 'Needs an admin account (403 otherwise).',
};

const errorSchema = { type: 'object', properties: { error: { type: 'string' }, requestId: { type: 'string', description: 'Only on 500: quote it when reporting a problem.' } }, required: ['error'] };

const toOpenApiPath = (p: string) => p.replace(/:([A-Za-z]+)/g, '{$1}');

function operation(r: RouteDoc) {
  const params = [...r.path.matchAll(/:([A-Za-z]+)/g)].map((m) => ({ name: m[1], in: 'path', required: true, schema: { type: 'string' } }));
  const query = (r.query ?? []).map((q) => ({ name: q.name, in: 'query', required: !!q.required, description: q.description, schema: q.schema }));
  const op: Record<string, unknown> = {
    tags: [r.tag],
    summary: r.summary,
    description: [r.description, ACCESS_TEXT[r.access]].filter(Boolean).join('\n\n'),
    operationId: `${r.method}${r.path.replace(/[^A-Za-z0-9]+(.)?/g, (_, ch: string | undefined) => (ch ? ch.toUpperCase() : ''))}`,
    'x-access': r.access,
  };
  if (params.length || query.length) op.parameters = [...params, ...query];
  if (r.access === 'member' || r.access === 'admin') op.security = [{ session: [] }];
  if (r.body) {
    const content =
      r.body instanceof z.ZodType
        ? { 'application/json': { schema: z.toJSONSchema(r.body, { io: 'input', unrepresentable: 'any' }) } }
        : { [r.body.contentType]: { schema: { description: r.body.description } } };
    op.requestBody = { required: true, content };
  }
  const responses: Record<string, unknown> = {};
  const listed = r.responses ?? {};
  if (!Object.keys(listed).some((k) => Number(k) < 400)) responses['200'] = { description: 'OK' };
  for (const [code, text] of Object.entries(listed)) {
    responses[code] = Number(code) >= 400 ? { description: text, content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } } : { description: text };
  }
  if (r.access === 'member' && !listed[401]) responses['401'] = { $ref: '#/components/responses/SignIn' };
  responses['500'] = { $ref: '#/components/responses/ServerError' };
  op.responses = responses;
  return op;
}

export function buildOpenApi(version: string) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const r of ROUTES) (paths[toOpenApiPath(r.path)] ??= {})[r.method] = operation(r);
  return {
    openapi: '3.1.0',
    info: {
      title: 'Vocab platform API',
      version,
      description: [
        'The JSON API behind the local vocabulary practice site. The website uses exactly these routes.',
        'Sessions are a `vp_session` cookie set by the sign-in routes; guests get one automatically when they practise.',
        'Writes from a browser must come from this site (Origin check). Scripts can call the API by sending `Content-Type: application/json`.',
        'Errors are `{ "error": "..." }` with a matching status; every response carries an `X-Request-Id` header.',
      ].join('\n\n'),
      license: { name: 'Private' },
    },
    servers: [{ url: '/', description: 'This server' }],
    tags: ['System', 'Accounts', 'Practice', 'My learning', 'Studio', 'Moderation'].map((name) => ({ name })),
    paths,
    components: {
      securitySchemes: { session: { type: 'apiKey', in: 'cookie', name: 'vp_session', description: 'Set by /api/auth/register, /api/auth/login or Google sign-in.' } },
      schemas: { Error: errorSchema },
      responses: {
        SignIn: { description: 'Sign in first.', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
        ServerError: { description: 'Something went wrong on the server; the body has a requestId.', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
      },
    },
  };
}

export type OpenApiDocument = ReturnType<typeof buildOpenApi>;
