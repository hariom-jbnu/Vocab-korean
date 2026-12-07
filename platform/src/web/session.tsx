/** Who is signed in (or a guest), shared across pages. */
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Creator, User } from '../core/types';
import { api } from './api';
import { noteAccount } from './offline/caches';
import { setOutboxOwner } from './outbox';

interface SessionValue {
  user: User | null;
  creator: Creator | null;
  /** True until we know who is signed in. */
  loading: boolean;
  /** True once the site settings (tenant, sign-in provider) are known; often at once, from the page. */
  configReady: boolean;
  tenant: string | null;
  google: 'mock' | 'google';
  refresh: () => Promise<void>;
}

const Ctx = createContext<SessionValue>({ user: null, creator: null, loading: true, configReady: false, tenant: null, google: 'mock', refresh: async () => {} });

type SiteConfig = Awaited<ReturnType<typeof api.config>>;

/** Settings the server wrote into the page (server/http/page.ts). Missing when the service worker served its own copy of the page. */
function pageConfig(): SiteConfig | null {
  try {
    const text = document.getElementById('vp-config')?.textContent;
    return text ? (JSON.parse(text) as SiteConfig) : null;
  } catch {
    return null;
  }
}
const fromPage = typeof document === 'undefined' ? null : pageConfig();

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<Omit<SessionValue, 'refresh'>>({
    user: null,
    creator: null,
    loading: true,
    configReady: !!fromPage,
    tenant: fromPage?.tenant ?? null,
    google: fromPage?.google ?? 'mock',
  });

  const refresh = useCallback(async () => {
    try {
      const [me, cfg] = await Promise.all([api.me(), fromPage ?? api.config()]);
      // Offline the answer may be the service worker's copy; an account switch empties that copy.
      if (navigator.onLine) await noteAccount(me.user?.id ?? null);
      // Answers waiting on this device are sent only under the account that gave them.
      setOutboxOwner(me.user);
      setState({ user: me.user, creator: me.creator, loading: false, configReady: true, tenant: cfg.tenant, google: cfg.google });
    } catch {
      setState((s) => ({ ...s, loading: false, configReady: true }));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return <Ctx.Provider value={{ ...state, refresh }}>{children}</Ctx.Provider>;
}

export const useSession = () => useContext(Ctx);
