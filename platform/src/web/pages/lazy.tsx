/**
 * Pages loaded on demand. A learner who opens a deck link downloads the
 * practice screens, not the studio, the manual or the admin pages; those
 * come as separate files the first time someone opens them (the service
 * worker keeps them all for offline use).
 */
import { Component, lazy, useEffect, useState, type ComponentType, type ReactNode } from 'react';

/**
 * A page component loaded on first use. When the file is stale and the tab is
 * reloading (reloadOnStaleFiles), Vite resolves the import with nothing: keep
 * showing the loading note until the reload happens instead of failing.
 */
const page = <K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) => lazy(() => load().then((m) => (m ? { default: m[name] } : new Promise<never>(() => {}))));

export const loadPractice = () => import('./Practice');
export const PracticePage = page(loadPractice, 'PracticePage');
export const StudioPage = page(() => import('./Studio'), 'StudioPage');
export const NewDeckPage = page(() => import('./NewDeck'), 'NewDeckPage');
export const EditDeckPage = page(() => import('./EditDeck'), 'EditDeckPage');
export const AdminPage = page(() => import('./Admin'), 'AdminPage');
export const DocsPage = page(() => import('./Docs'), 'DocsPage');
export const ApiReferencePage = page(() => import('./ApiReference'), 'ApiReferencePage');
export const DashboardPage = page(() => import('./Dashboard'), 'DashboardPage');
export const AccountPage = page(() => import('./Account'), 'AccountPage');
export const LoginPage = page(() => import('./Login'), 'LoginPage');
export const ResetPasswordPage = page(() => import('./ResetPassword'), 'ResetPasswordPage');

/** Fetch the practice screens ahead of time (from the deck page), so pressing a mode starts at once. */
export function preloadPractice() {
  void loadPractice().catch(() => {});
}

/** Shown while a page file loads: nothing at first (most loads are instant), then a quiet note. */
export function PageFallback() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setShow(true), 300);
    return () => clearTimeout(t);
  }, []);
  return show ? (
    <div className="py-16 text-center text-slate-500" role="status">
      Loading…
    </div>
  ) : null;
}

/**
 * A page file that cannot be fetched (offline before it was ever saved, or a
 * release that replaced it) shows a way out instead of a blank screen.
 * `resetKey` (the path) clears the error when the learner goes elsewhere.
 */
export class PageErrorBoundary extends Component<{ resetKey: string; children: ReactNode }, { failed: boolean; key: string }> {
  state = { failed: false, key: this.props.resetKey };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  static getDerivedStateFromProps(props: { resetKey: string }, state: { failed: boolean; key: string }) {
    return props.resetKey !== state.key ? { failed: false, key: props.resetKey } : null;
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="card mx-auto max-w-xl space-y-3 text-center" role="alert">
        <h1 className="text-xl font-bold">This page could not load</h1>
        <p className="text-slate-600">Check your connection, then reload. Decks saved for offline still open from the home page.</p>
        <button className="btn-primary" onClick={() => window.location.reload()}>
          Reload the page
        </button>
      </div>
    );
  }
}

/**
 * After a new release, a tab opened before it may ask for page files that no
 * longer exist. Reload once to get the new ones; if that just happened, let
 * the error show instead of reloading in a loop. Offline, a reload would only
 * swap the page for the browser's "no internet" screen, so the error shows.
 */
export function reloadOnStaleFiles() {
  window.addEventListener('vite:preloadError', (event) => {
    if (!navigator.onLine) return;
    const key = 'vp_stale_reload_at';
    const last = Number(sessionStorage.getItem(key) ?? 0);
    if (Date.now() - last < 30_000) return;
    sessionStorage.setItem(key, String(Date.now()));
    event.preventDefault();
    window.location.reload();
  });
}
