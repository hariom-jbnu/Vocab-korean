import { Suspense, useEffect, useRef, useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { resolveRoute } from '../core/tenant';
import { api } from './api';
import { useSession } from './session';
import { answerOutbox } from './outbox';
import { HomePage } from './pages/Home';
import { DeckPage } from './pages/Deck';
import { CreatorPage } from './pages/Creator';
import {
  AccountPage,
  AdminPage,
  ApiReferencePage,
  DashboardPage,
  DocsPage,
  EditDeckPage,
  LoginPage,
  NewDeckPage,
  PageErrorBoundary,
  PageFallback,
  PracticePage,
  ResetPasswordPage,
  StudioPage,
} from './pages/lazy';
import { OfflineBanners } from './offline/Banners';

export function App() {
  const { tenant, configReady } = useSession();
  const { pathname } = useLocation();
  // On a creator subdomain (ravi.localhost), the home page is that creator's page.
  const tenantHome = tenant && pathname === '/';

  return (
    <div className="flex min-h-screen flex-col">
      <Header />
      <OfflineBanners />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-6 sm:py-8">
        <PageErrorBoundary resetKey={pathname}>
          <Suspense fallback={<PageFallback />}>
            <Routes>
              <Route path="/" element={!configReady ? null : tenantHome ? <CreatorPage slug={tenant} /> : <HomePage />} />
              <Route path="/p/:code" element={<DeckPage />} />
              <Route path="/p/:code/:mode" element={<PracticePage />} />
              <Route path="/me" element={<DashboardPage />} />
              <Route path="/account" element={<AccountPage />} />
              <Route path="/login" element={<LoginPage />} />
              <Route path="/reset-password" element={<ResetPasswordPage />} />
              <Route path="/studio" element={<StudioPage />} />
              <Route path="/studio/new" element={<NewDeckPage />} />
              <Route path="/studio/decks/:id" element={<EditDeckPage />} />
              <Route path="/admin" element={<AdminPage />} />
              <Route path="/docs" element={<DocsPage />} />
              <Route path="/docs/api" element={<ApiReferencePage />} />
              <Route path="*" element={<CatchAll />} />
            </Routes>
          </Suspense>
        </PageErrorBoundary>
      </main>
      <footer className="border-t border-slate-200 px-4 py-4 text-center text-xs text-slate-500">
        Local prototype · data stays on this computer ·{' '}
        <Link to="/docs" className="underline">
          Manual
        </Link>{' '}
        ·{' '}
        <Link to="/docs/api" className="underline">
          API
        </Link>{' '}
        ·{' '}
        <Link to="/account" className="whitespace-nowrap underline">
          Your data
        </Link>
      </footer>
    </div>
  );
}

/** /@ravi -> creator page, /A7K9 -> practice that deck, else not found. */
function CatchAll() {
  const { pathname } = useLocation();
  const route = resolveRoute(window.location.host, pathname, 'localhost');
  if (route.kind === 'creator') return <CreatorPage slug={route.slug} />;
  if (route.kind === 'deck') return <Navigate to={`/p/${route.code}`} replace />;
  return (
    <div className="card text-center">
      <h1 className="text-xl font-bold">Page not found</h1>
      <p className="mt-2 text-slate-600">
        Looking for a deck?{' '}
        <Link to="/" className="text-brand underline">
          Enter its 4-character code
        </Link>
        .
      </p>
    </div>
  );
}

/** Where the header goes. On a phone the same list opens from the Menu button. */
function places(admin: boolean) {
  return [
    { to: '/', label: 'Practice', end: true },
    { to: '/me', label: 'My learning' },
    { to: '/studio', label: 'Studio' },
    { to: '/docs', label: 'Manual' },
    ...(admin ? [{ to: '/admin', label: 'Admin' }] : []),
  ];
}

function Header() {
  const { user, refresh } = useSession();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const headerRef = useRef<HTMLElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const member = user?.kind === 'member';
  const list = places(user?.role === 'admin');
  // Every link and button in the header is at least 44 px tall, so it is easy to tap.
  const link = ({ isActive }: { isActive: boolean }) =>
    `inline-flex min-h-11 shrink-0 items-center rounded-lg px-3 text-sm ${isActive ? 'bg-slate-100 font-semibold' : 'text-slate-600 hover:bg-slate-100'}`;
  const menuItem = ({ isActive }: { isActive: boolean }) =>
    `flex min-h-12 w-full items-center rounded-lg px-3 text-left ${isActive ? 'bg-slate-100 font-semibold' : 'text-slate-700 hover:bg-slate-100'}`;

  // Opening a page closes the menu.
  useEffect(() => setMenuOpen(false), [pathname]);

  // Escape closes the menu and returns focus to its button; so does a tap outside the header.
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setMenuOpen(false);
      menuButton.current?.focus();
    };
    const onPointer = (e: PointerEvent) => {
      if (!headerRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [menuOpen]);

  async function logout() {
    setMenuOpen(false);
    // Send waiting answers while they still belong to this account.
    await answerOutbox.flush({ force: true }).catch(() => {});
    await api.logout();
    await refresh();
    navigate('/');
  }

  return (
    <header ref={headerRef} className="sticky top-0 z-20 border-b border-slate-200 bg-white/90 backdrop-blur">
      <div className="mx-auto flex max-w-5xl items-center gap-1 px-4 py-1.5 whitespace-nowrap">
        <Link to="/" className="mr-2 flex min-h-11 min-w-11 shrink-0 items-center gap-2 font-bold">
          <span aria-hidden="true" className="grid h-8 w-8 place-items-center rounded-lg bg-[#0f766e] text-sm text-white">
            V
          </span>
          {/* Read out on every screen size, shown from small tablets up. */}
          <span className="sr-only sm:not-sr-only">Vocab</span>
        </Link>
        <nav aria-label="Main" className="hidden min-w-0 flex-1 gap-1 md:flex">
          {list.map((p) => (
            <NavLink key={p.to} to={p.to} end={p.end} className={link}>
              {p.label}
            </NavLink>
          ))}
        </nav>
        <div className="ml-auto flex shrink-0 items-center gap-1 text-sm">
          {member ? (
            <>
              <Link to="/account" className="hidden min-h-11 max-w-48 items-center truncate rounded-lg px-3 text-slate-600 hover:bg-slate-100 md:inline-flex" title="Your account and data">
                <span className="truncate">{user.displayName}</span>
              </Link>
              <button className="hidden min-h-11 items-center rounded-lg px-3 text-slate-600 hover:bg-slate-100 md:inline-flex" onClick={logout}>
                Sign out
              </button>
            </>
          ) : (
            <Link to="/login" className="inline-flex min-h-11 items-center rounded-lg bg-slate-900 px-3 text-white">
              Sign in
            </Link>
          )}
          <button
            ref={menuButton}
            type="button"
            className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-lg px-2.5 text-slate-700 hover:bg-slate-100 md:hidden"
            aria-expanded={menuOpen}
            aria-controls="site-menu"
            onClick={() => setMenuOpen((open) => !open)}
          >
            <svg aria-hidden="true" viewBox="0 0 20 20" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              {menuOpen ? <path d="M5 5l10 10M15 5L5 15" /> : <path d="M3 6h14M3 10h14M3 14h14" />}
            </svg>
            Menu
          </button>
        </div>
      </div>
      {menuOpen && (
        <nav id="site-menu" aria-label="Main" className="border-t border-slate-200 bg-white px-4 pt-2 pb-3 md:hidden">
          <ul className="mx-auto max-w-5xl">
            {list.map((p) => (
              <li key={p.to}>
                <NavLink to={p.to} end={p.end} className={menuItem}>
                  {p.label}
                </NavLink>
              </li>
            ))}
          </ul>
          {member && (
            <ul className="mx-auto mt-2 max-w-5xl border-t border-slate-200 pt-2">
              <li>
                <NavLink to="/account" className={menuItem}>
                  <span className="truncate">
                    Your account <span className="text-slate-500">· {user.displayName}</span>
                  </span>
                </NavLink>
              </li>
              <li>
                <button type="button" className={menuItem({ isActive: false })} onClick={logout}>
                  Sign out
                </button>
              </li>
            </ul>
          )}
        </nav>
      )}
    </header>
  );
}
