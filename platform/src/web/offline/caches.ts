/**
 * Offline practice: what the service worker keeps (names shared with
 * vite.config.ts) and the decks a learner saved on this device.
 *
 * - decks:   GET /api/decks/code/:code, network first.
 * - learner: who is signed in and their memory per deck, network first;
 *            emptied whenever the signed-in account changes.
 * - media:   recordings and pictures, cache first (ids never change).
 */
export const OFFLINE_CACHES = { decks: 'vp-decks', learner: 'vp-learner', media: 'vp-media' } as const;

const SAVED_KEY = 'vp_offline_decks_v1';
const LAST_USER_KEY = 'vp_last_user_v1';

export interface SavedDeck {
  code: string;
  title: string;
  /** ISO time of the last save. */
  savedAt: string;
  words: number;
  /** Media URLs kept for this deck, so "Remove" can let them go. */
  media: string[];
}

const hasCaches = () => typeof caches !== 'undefined';

export function savedDecks(): Record<string, SavedDeck> {
  try {
    return JSON.parse(localStorage.getItem(SAVED_KEY) || '{}') as Record<string, SavedDeck>;
  } catch {
    return {};
  }
}

function writeSaved(all: Record<string, SavedDeck>) {
  localStorage.setItem(SAVED_KEY, JSON.stringify(all));
  window.dispatchEvent(new Event('vp-offline-decks'));
}

/** True once a service worker controls this page, so requests can be kept for offline use. */
export const offlineSupported = () => typeof navigator !== 'undefined' && 'serviceWorker' in navigator && hasCaches();
export const offlineReady = () => offlineSupported() && !!navigator.serviceWorker.controller;

export interface SaveTarget {
  code: string;
  title: string;
  deckId: string;
  words: number;
  mediaIds: string[];
}

const SKILLS = ['vocab', 'listening', 'reading', 'writing'] as const;

/**
 * Keep a deck for offline practice: its words, the learner's memory for
 * each skill, and every recording and picture. Requests go through the
 * service worker, which stores them; files already kept are skipped.
 */
export async function saveDeckOffline(t: SaveTarget, onProgress: (done: number, total: number) => void): Promise<SavedDeck> {
  if (!offlineReady()) throw new Error('This browser is not ready for offline use yet. Reload the page and try again.');
  const deck = await fetch(`/api/decks/code/${encodeURIComponent(t.code)}`, { credentials: 'same-origin' });
  if (!deck.ok) throw new Error('The deck could not be loaded. Check the connection and try again.');
  await Promise.all(SKILLS.map((s) => fetch(`/api/progress/${t.deckId}?skill=${s}`, { credentials: 'same-origin' }).catch(() => null)));

  const media = [...new Set(t.mediaIds)].map((id) => `/media/${encodeURIComponent(id)}`);
  const cache = await caches.open(OFFLINE_CACHES.media);
  let done = 0;
  let failed = 0;
  onProgress(0, media.length);
  // A few at a time: fast on good connections, gentle on phones.
  const queue = [...media];
  await Promise.all(
    Array.from({ length: Math.min(4, queue.length) }, async () => {
      for (let url = queue.shift(); url; url = queue.shift()) {
        if (!(await cache.match(url))) {
          const res = await fetch(url, { credentials: 'same-origin' }).catch(() => null);
          if (res?.ok) await cache.put(url, res);
          else failed++;
        }
        onProgress(++done, media.length);
      }
    }),
  );
  if (failed) throw new Error(`${failed} of ${media.length} files could not be saved. Check the connection and try again.`);
  const saved: SavedDeck = { code: t.code, title: t.title, savedAt: new Date().toISOString(), words: t.words, media };
  writeSaved({ ...savedDecks(), [t.code]: saved });
  return saved;
}

/** Let a saved deck go: its files (unless another saved deck uses them) and its words. */
export async function removeDeckOffline(code: string): Promise<void> {
  const all = savedDecks();
  const deck = all[code];
  delete all[code];
  writeSaved(all);
  if (!deck || !hasCaches()) return;
  const stillUsed = new Set(Object.values(all).flatMap((d) => d.media));
  const media = await caches.open(OFFLINE_CACHES.media);
  await Promise.all(deck.media.filter((u) => !stillUsed.has(u)).map((u) => media.delete(u)));
  const decks = await caches.open(OFFLINE_CACHES.decks);
  await decks.delete(`/api/decks/code/${encodeURIComponent(code)}`);
}

/**
 * Call with the signed-in account (or null) after each session check. When
 * it changed, the previous person's cached memory and identity are dropped,
 * so a shared device never shows one learner another's progress.
 */
export async function noteAccount(userId: string | null): Promise<void> {
  const key = userId ?? 'none';
  let last: string | null = null;
  try {
    last = localStorage.getItem(LAST_USER_KEY);
    localStorage.setItem(LAST_USER_KEY, key);
  } catch {
    return;
  }
  if (last !== null && last !== key && hasCaches()) await caches.delete(OFFLINE_CACHES.learner);
}
