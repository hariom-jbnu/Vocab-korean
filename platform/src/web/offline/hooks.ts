import { useEffect, useState } from 'react';
import { savedDecks, type SavedDeck } from './caches';

/** navigator.onLine, kept current. */
export function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  return online;
}

/** The decks saved on this device, kept current across tabs. */
export function useSavedDecks(): Record<string, SavedDeck> {
  const [decks, setDecks] = useState(savedDecks);
  useEffect(() => {
    const update = () => setDecks(savedDecks());
    window.addEventListener('vp-offline-decks', update);
    window.addEventListener('storage', update);
    return () => {
      window.removeEventListener('vp-offline-decks', update);
      window.removeEventListener('storage', update);
    };
  }, []);
  return decks;
}

/** True once a service worker controls the page (it may take over a moment after the first visit). */
export function useServiceWorkerReady(): boolean {
  const [ready, setReady] = useState(() => typeof navigator !== 'undefined' && !!navigator.serviceWorker?.controller);
  useEffect(() => {
    const sw = navigator.serviceWorker;
    if (!sw) return;
    const update = () => setReady(!!sw.controller);
    sw.addEventListener('controllerchange', update);
    return () => sw.removeEventListener('controllerchange', update);
  }, []);
  return ready;
}
