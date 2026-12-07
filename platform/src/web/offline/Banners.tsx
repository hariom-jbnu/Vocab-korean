import { useRegisterSW } from 'virtual:pwa-register/react';
import { useOnline } from './hooks';

/**
 * Registers the service worker (production builds only) and shows two
 * notices under the header: "you are offline" and "a new version is ready".
 * The new version waits for the learner's click, never reloading mid-session.
 */
export function OfflineBanners() {
  const online = useOnline();
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({ immediate: true });

  if (online && !needRefresh) return null;
  return (
    <div className="border-b border-slate-200 bg-amber-50 text-sm text-amber-950" role="status">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2">
        {!online && <span>You are offline. Saved decks still work, and answers are kept on this device until the connection is back.</span>}
        {online && needRefresh && (
          <>
            <span>A new version of the site is ready.</span>
            <button className="rounded-lg bg-amber-900 px-2.5 py-1 text-white" onClick={() => void updateServiceWorker(true)}>
              Reload
            </button>
            <button className="underline" onClick={() => setNeedRefresh(false)}>
              Later
            </button>
          </>
        )}
      </div>
    </div>
  );
}
