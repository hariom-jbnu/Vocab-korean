import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { PracticeDeck } from '../../core/types';
import { api } from '../api';
import { removeDeckOffline, saveDeckOffline } from './caches';
import { useOnline, useSavedDecks, useServiceWorkerReady } from './hooks';

const files = (n: number) => `${n} ${n === 1 ? 'recording or picture' : 'recordings and pictures'}`;
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** "Save for offline" on a deck page: words, the learner's memory, recordings and pictures. */
export function SaveOffline({ data }: { data: PracticeDeck }) {
  const { deck, cards } = data;
  const saved = useSavedDecks()[deck.code];
  const ready = useServiceWorkerReady();
  const online = useOnline();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mediaIds = cards.flatMap((c) => [c.audioMediaId, c.imageMediaId]).filter((id): id is string => !!id);

  if (!('serviceWorker' in navigator)) return null;

  async function save() {
    setError(null);
    setBusy('Saving…');
    try {
      // Who is signed in, the site settings and the home page summary, so the app starts offline as it does online.
      await Promise.allSettled([api.me(), api.config(), api.dashboard()]);
      await saveDeckOffline({ code: deck.code, title: deck.title, deckId: deck.id, words: cards.length, mediaIds }, (done, total) =>
        setBusy(total ? `Saving recordings and pictures: ${done} of ${total}…` : 'Saving…'),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="card flex flex-wrap items-center gap-3" aria-labelledby="offline-title">
      <div className="min-w-0 flex-1">
        <h2 id="offline-title" className="font-semibold">
          {saved ? 'Saved for offline' : 'Practise without a connection'}
        </h2>
        <p className="text-sm text-slate-600">
          {saved
            ? `Saved on this device ${when(saved.savedAt)}: ${saved.words} words${saved.media.length ? ` and ${files(saved.media.length)}` : ''}. Answers given offline are sent when you are back online.`
            : `Keep the ${cards.length} words${mediaIds.length ? `, ${files(new Set(mediaIds).size)}` : ''} and your progress on this device, for the train or a flight.`}
          {!ready && online && ' Getting this page ready for offline use…'}
        </p>
        {busy && (
          <p className="mt-1 text-sm text-slate-600" role="status">
            {busy}
          </p>
        )}
        {error && (
          <p className="mt-1 text-sm text-red-700" role="alert">
            {error}
          </p>
        )}
      </div>
      <div className="flex gap-2">
        <button className={saved ? 'btn-ghost' : 'btn-primary'} onClick={save} disabled={!ready || !online || busy !== null}>
          {saved ? 'Update' : 'Save for offline'}
        </button>
        {saved && (
          <button className="btn-ghost" onClick={() => void removeDeckOffline(deck.code)} disabled={busy !== null}>
            Remove
          </button>
        )}
      </div>
    </section>
  );
}

/** Decks saved on this device, for the home page (most useful when the app opens offline). */
export function SavedDeckList({ className = '' }: { className?: string }) {
  const decks = Object.values(useSavedDecks()).sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  if (!decks.length) return null;
  return (
    <section className={`card ${className}`} aria-labelledby="saved-title">
      <h2 id="saved-title" className="font-semibold">
        Saved on this device
      </h2>
      <ul className="mt-2 divide-y divide-slate-100">
        {decks.map((d) => (
          <li key={d.code} className="flex items-center gap-3 py-2">
            <span className="rounded-lg bg-slate-900 px-2 py-0.5 font-mono text-sm font-bold tracking-widest text-white">{d.code}</span>
            <Link to={`/p/${d.code}`} className="min-w-0 flex-1 truncate underline">
              {d.title}
            </Link>
            <span className="text-xs text-slate-500">{d.words} words</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
