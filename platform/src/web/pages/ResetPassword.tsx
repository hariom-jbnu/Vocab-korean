import { useEffect, useId, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, ApiError } from '../api';
import { ErrorNote, Spinner } from '../components/ui';
import { useSession } from '../session';
import type { LoginState } from './Login';

type Stage = { kind: 'checking' } | { kind: 'unusable'; message: string } | { kind: 'ready'; username: string; displayName: string };

const NO_SECRET = 'This page needs the reset link you were given. Open the whole link, including the part after #.';

/**
 * Choose a new password with a one-time link from an admin
 * (/reset-password#secret). The secret is read once and then taken out of
 * the address bar, so it does not stay in history or show in a screenshot.
 */
export function ResetPasswordPage() {
  const [token] = useState(() => window.location.hash.slice(1));
  const [stage, setStage] = useState<Stage>(token ? { kind: 'checking' } : { kind: 'unusable', message: NO_SECRET });
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { refresh } = useSession();
  const navigate = useNavigate();
  const id = useId();

  useEffect(() => {
    if (window.location.hash) navigate(window.location.pathname, { replace: true });
    if (!token) return;
    let live = true;
    api.checkResetLink(token).then(
      (r) => live && setStage({ kind: 'ready', username: r.username, displayName: r.displayName }),
      (e: Error) => live && setStage({ kind: 'unusable', message: e.message }),
    );
    return () => {
      live = false;
    };
  }, [token, navigate]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { username } = await api.resetPassword({ token, password });
      // If this browser was signed in to the account, that session ended too.
      await refresh();
      const state: LoginState = { username, passwordReset: true };
      navigate('/login?next=%2F', { replace: true, state });
    } catch (err) {
      if (err instanceof ApiError && err.status === 410) setStage({ kind: 'unusable', message: err.message });
      else setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-sm">
      <div className="card space-y-3">
        <h1 className="text-xl font-bold">Choose a new password</h1>
        {stage.kind === 'checking' && <Spinner />}
        {stage.kind === 'unusable' && (
          <>
            <ErrorNote error={stage.message} />
            <Link to="/login" className="btn-ghost w-full">
              Go to sign in
            </Link>
          </>
        )}
        {stage.kind === 'ready' && (
          <form onSubmit={submit} className="space-y-3">
            <p className="text-sm text-slate-600">
              For <b>{stage.displayName}</b> ({stage.username}). Every device signed in to this account is signed out, then you sign in with the new password.
            </p>
            {/* The username, hidden, lets password managers file the new password under the right account. */}
            <input type="text" name="username" autoComplete="username" value={stage.username} readOnly hidden />
            <div>
              <label htmlFor={`${id}-new`} className="mb-1 block text-sm font-medium">
                New password
              </label>
              <input
                id={`${id}-new`}
                className="input"
                type="password"
                autoComplete="new-password"
                aria-describedby={`${id}-hint`}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setError(null);
                }}
              />
              <p id={`${id}-hint`} className="mt-1 text-sm text-slate-500">
                At least 8 characters; a few words in a row work well. Very common passwords are refused.
              </p>
            </div>
            <ErrorNote error={error} />
            <button className="btn-primary w-full" disabled={busy || !password}>
              {busy ? 'Saving…' : 'Set new password'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
