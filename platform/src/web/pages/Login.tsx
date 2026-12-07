import { useId, useState, type FormEvent } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useSession } from '../session';
import { ErrorNote } from '../components/ui';

/** Set by the reset-password page, so the learner lands here with their username filled in. */
export interface LoginState {
  username?: string;
  passwordReset?: boolean;
}

export function LoginPage() {
  const arrived = (useLocation().state ?? {}) as LoginState;
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState(arrived.username ?? '');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { refresh, google, user } = useSession();
  const navigate = useNavigate();
  const next = useSearchParams()[0].get('next') ?? '/studio';
  const id = useId();

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === 'login') await api.login({ username, password });
      else await api.register({ username, password, displayName: displayName || undefined });
      await refresh();
      navigate(next);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-sm">
      <div className="card">
        <div className="mb-4 grid grid-cols-2 rounded-xl bg-slate-100 p-1 text-sm">
          {(['login', 'register'] as const).map((m) => (
            <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)} className={`min-h-11 rounded-lg ${mode === m ? 'bg-white font-semibold shadow-sm' : 'text-slate-600'}`}>
              {m === 'login' ? 'Sign in' : 'Create account'}
            </button>
          ))}
        </div>
        {arrived.passwordReset && mode === 'login' && (
          <p role="status" className="mb-3 rounded-lg bg-teal-50 px-3 py-2 text-sm text-teal-900">
            Your password is changed. Sign in with the new one.
          </p>
        )}
        {user?.kind === 'guest' && <p className="mb-3 rounded-lg bg-teal-50 px-3 py-2 text-sm text-teal-900">Your guest progress moves to your account when you sign in.</p>}
        <form onSubmit={submit} className="space-y-3">
          <div>
            <label htmlFor={`${id}-user`} className="mb-1 block text-sm font-medium">
              Username
            </label>
            <input id={`${id}-user`} className="input" autoComplete="username" autoCapitalize="none" spellCheck={false} value={username} onChange={(e) => setUsername(e.target.value)} />
          </div>
          {mode === 'register' && (
            <div>
              <label htmlFor={`${id}-name`} className="mb-1 block text-sm font-medium">
                Name shown to students <span className="font-normal text-slate-500">(optional)</span>
              </label>
              <input id={`${id}-name`} className="input" autoComplete="name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
            </div>
          )}
          <div>
            <label htmlFor={`${id}-password`} className="mb-1 block text-sm font-medium">
              Password
            </label>
            <input id={`${id}-password`} className="input" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          {mode === 'register' && (
            <p className="text-xs text-slate-500">3 to 24 letters, numbers or _. Password at least 8 characters; a few words in a row work well. Very common passwords are refused.</p>
          )}
          <ErrorNote error={error} />
          <button className="btn-primary w-full" disabled={busy}>
            {mode === 'login' ? 'Sign in' : 'Create account'}
          </button>
        </form>
        {mode === 'login' && (
          <details className="mt-1 text-sm text-slate-600">
            <summary className="cursor-pointer py-3 text-center text-brand underline">Forgot your password?</summary>
            <p className="mt-2">
              Ask the person who runs this site for a reset link: it lets you choose a new password. If you signed up with Google, use Continue with Google below.
            </p>
          </details>
        )}
        <div className="my-4 flex items-center gap-3 text-xs text-slate-500">
          <span className="h-px flex-1 bg-slate-200" />
          or
          <span className="h-px flex-1 bg-slate-200" />
        </div>
        <a href={`/api/auth/google/start?next=${encodeURIComponent(next)}`} className="btn-ghost w-full">
          <span className="font-bold text-blue-600">G</span> Continue with Google
        </a>
        {google === 'mock' && <p className="mt-2 text-center text-xs text-slate-500">Local mode: opens a pretend Google page. No real account needed.</p>}
        <p className="mt-4 text-center text-xs text-slate-500">Sample accounts after seeding: demo / demo1234 (admin), ravi / ravi1234</p>
      </div>
    </div>
  );
}
