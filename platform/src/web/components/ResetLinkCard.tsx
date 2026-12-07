import { useId, useState, type FormEvent } from 'react';
import { api, type ResetLink } from '../api';
import { ErrorNote } from './ui';

/** Admin: make a one-time link for someone who forgot their password, then copy it to hand over. */
export function ResetLinkCard() {
  const [username, setUsername] = useState('');
  const [link, setLink] = useState<ResetLink | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const id = useId();

  // The server builds the address from PUBLIC_URL when it is set; otherwise this site's own address is right.
  const address = link ? (link.url ?? new URL(link.path, window.location.origin).href) : '';

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setLink(null);
    setCopied(false);
    try {
      setLink(await api.makeResetLink(username.trim()));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
    } catch {
      setError('This browser would not copy it. Select the link and copy it yourself.');
    }
  }

  return (
    <section aria-labelledby={`${id}-h`} className="card space-y-3">
      <h2 id={`${id}-h`} className="text-lg font-semibold">
        Help someone sign in
      </h2>
      <p className="text-sm text-slate-600">
        For someone who forgot their password: make a link that lets them choose a new one. It works once, within 24 hours, and signs out all their devices. Give it to them yourself, in person or in a
        message. People who use Google sign in with Google instead.
      </p>
      <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1">
          <label htmlFor={`${id}-user`} className="mb-1 block text-sm font-medium">
            Their username
          </label>
          <input
            id={`${id}-user`}
            className="input"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            value={username}
            onChange={(e) => {
              setUsername(e.target.value);
              setError(null);
            }}
          />
        </div>
        <button className="btn-primary" disabled={busy || !username.trim()}>
          {busy ? 'Making…' : 'Make reset link'}
        </button>
      </form>
      <ErrorNote error={error} />
      {link && (
        <div role="status" className="space-y-2 rounded-xl bg-teal-50 p-3 text-sm text-teal-900">
          <p>
            Link for <b>{link.displayName}</b> ({link.username}). It works once, until {new Date(link.expiresAt).toLocaleString()}.
          </p>
          <div className="flex flex-wrap gap-2">
            <input aria-label="Reset link" readOnly value={address} className="input min-w-0 flex-1 font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
            <button type="button" className="btn-ghost" onClick={copy}>
              {copied ? 'Copied' : 'Copy link'}
            </button>
          </div>
          <p>Making another link for {link.username} stops this one working.</p>
        </div>
      )}
    </section>
  );
}
