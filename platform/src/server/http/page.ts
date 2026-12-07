/**
 * The website's one HTML page, with two additions made per request:
 *
 * - the settings the site needs before anything else (base domain, sign-in
 *   provider, and which creator's subdomain this is), as a JSON data block,
 *   so the first screen does not wait for a round trip to /api/config;
 * - on a deck link (/p/A7K9 or /p/A7K9/vocab), a preload of that deck, so the
 *   words download while the scripts do instead of after them.
 *
 * A JSON data block is not executed, so the strict Content Security Policy
 * (scripts from our own files only) still holds. Offline, the service worker
 * serves the built page without these, and the site asks /api/config instead.
 */
import { slugFromHost } from '../../core/tenant';

export interface PageContext {
  host: string;
  path: string;
  baseDomain: string;
  google: 'mock' | 'google';
}

/** A deck code in the path, as the website will ask for it. */
const DECK_PATH = /^\/p\/([A-Za-z0-9]{4})(?:\/|$)/;

export function renderPage(template: string, ctx: PageContext): string {
  const config = { baseDomain: ctx.baseDomain, google: ctx.google, tenant: slugFromHost(ctx.host, ctx.baseDomain) };
  // "<" is escaped so no value can close the element early.
  let head = `<script id="vp-config" type="application/json">${JSON.stringify(config).replace(/</g, '\\u003c')}</script>`;
  const deck = DECK_PATH.exec(ctx.path);
  if (deck) head += `<link rel="preload" as="fetch" crossorigin="anonymous" href="/api/decks/code/${deck[1]}">`;
  return template.replace('</head>', `${head}</head>`);
}
