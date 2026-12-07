import { useEffect, useId, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Link } from 'react-router-dom';
import { confirmMatches, deleteConfirmWord, needsPassword } from '../../core/account';
import type { User } from '../../core/types';
import { api, type DeviceSession } from '../api';
import { ErrorNote, Spinner } from '../components/ui';
import { answerOutbox, useOutbox } from '../outbox';
import { useSession } from '../session';

/** "Your account": who is signed in, download everything, what waits on this device, and deleting the account. */
export function AccountPage() {
  const { user, loading } = useSession();
  const [deleted, setDeleted] = useState(false);
  // Bumped after a password change, so the device list shows who was signed out.
  const [devicesVersion, setDevicesVersion] = useState(0);

  if (loading) return <Spinner />;
  if (deleted)
    return (
      <div className="card mx-auto max-w-xl space-y-3 text-center" role="status">
        <h1 className="text-2xl font-bold">Your account is deleted</h1>
        <p className="text-slate-600">Everything it owned is gone from this site, and this browser is signed out.</p>
        <Link to="/" className="btn-ghost">
          Go to the home page
        </Link>
      </div>
    );
  if (!user)
    return (
      <div className="card mx-auto max-w-xl space-y-3 text-center">
        <h1 className="text-2xl font-bold">Your account</h1>
        <p className="text-slate-600">Nothing is stored for this browser yet. Practice a deck, or sign in, and your progress shows up here.</p>
        <div className="flex flex-wrap justify-center gap-2">
          <Link to="/" className="btn-primary">
            Enter a deck code
          </Link>
          <Link to="/login?next=/account" className="btn-ghost">
            Sign in
          </Link>
        </div>
      </div>
    );

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <h1 className="text-2xl font-bold">Your account</h1>
      <AccountCard user={user} />
      {needsPassword(user) && <PasswordCard username={user.username ?? ''} onChanged={() => setDevicesVersion((v) => v + 1)} />}
      {user.kind === 'member' && <DevicesCard version={devicesVersion} />}
      <section aria-labelledby="data-h" className="card space-y-3">
        <h2 id="data-h" className="text-lg font-semibold">
          Your data
        </h2>
        <p className="text-slate-600">
          One file with everything this site stores about you: your account, your decks and words, how well you know each word, every answer you gave, paused words, reports you filed and the files you
          uploaded (as links). Passwords and sign-in tokens are never in it.
        </p>
        <a className="btn-ghost" href={api.myDataUrl} download>
          Download my data
        </a>
      </section>
      <DeviceCard />
      <DeleteCard user={user} onDeleted={() => setDeleted(true)} />
    </div>
  );
}

function AccountCard({ user }: { user: User }) {
  const since = new Date(user.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
  if (user.kind === 'guest')
    return (
      <section aria-labelledby="who-h" className="card space-y-2">
        <h2 id="who-h" className="text-lg font-semibold">
          Practicing as a guest
        </h2>
        <p className="text-slate-600">Your progress is kept for this browser since {since}. Create an account to keep it on any device; everything you did as a guest comes along.</p>
        <Link to="/login?next=/account" className="btn-primary">
          Create an account
        </Link>
      </section>
    );
  return (
    <section aria-labelledby="who-h" className="card">
      <NameEditor user={user} />
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        {user.username && (
          <>
            <dt className="text-slate-500">Username</dt>
            <dd>{user.username}</dd>
          </>
        )}
        <dt className="text-slate-500">Signs in with</dt>
        <dd>{needsPassword(user) ? 'Username and password' : 'Google'}</dd>
        <dt className="text-slate-500">Member since</dt>
        <dd>{since}</dd>
        {user.role === 'admin' && (
          <>
            <dt className="text-slate-500">Role</dt>
            <dd>Admin (handles reports)</dd>
          </>
        )}
      </dl>
    </section>
  );
}

/** The account's name as a heading, changed in place (Enter saves, Escape keeps the old one). */
function NameEditor({ user }: { user: User }) {
  const { refresh } = useSession();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(user.displayName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useId();

  const stop = () => (setEditing(false), setName(user.displayName), setError(null));
  async function save(e?: FormEvent) {
    e?.preventDefault();
    if (name.trim() === user.displayName) return stop();
    setBusy(true);
    try {
      await api.rename(name);
      await refresh();
      setEditing(false);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const onKey = (e: KeyboardEvent) => e.key === 'Escape' && stop();

  if (!editing)
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 id="who-h" className="text-lg font-semibold">
          {user.displayName}
        </h2>
        <button className="tap text-sm text-slate-600 underline" onClick={() => (setName(user.displayName), setEditing(true))}>
          Change name
        </button>
      </div>
    );
  return (
    <form onSubmit={save} className="space-y-2">
      <h2 id="who-h" className="sr-only">
        {user.displayName}
      </h2>
      <label htmlFor={`${id}-name`} className="block text-sm font-medium">
        Name shown on your decks and page
      </label>
      <div className="flex flex-wrap gap-2">
        <input id={`${id}-name`} className="input min-w-0 flex-1" maxLength={60} autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={onKey} />
        <button className="btn-primary" disabled={busy || !name.trim()}>
          Save name
        </button>
        <button type="button" className="btn-ghost" onClick={stop}>
          Keep the old one
        </button>
      </div>
      <ErrorNote error={error} />
    </form>
  );
}

/** Change the password; every other browser is signed out. */
function PasswordCard({ username, onChanged }: { username: string; onChanged: () => void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const id = useId();

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const { ended } = await api.changePassword({ currentPassword: current, newPassword: next });
      setCurrent('');
      setNext('');
      setDone(`Password changed.${ended ? ` ${ended} other ${ended === 1 ? 'device was' : 'devices were'} signed out.` : ''}`);
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="password-h" className="card space-y-3">
      <h2 id="password-h" className="text-lg font-semibold">
        Password
      </h2>
      <form onSubmit={submit} className="space-y-3">
        {/* The username, hidden, lets password managers file the new password under the right account. */}
        <input type="text" name="username" autoComplete="username" value={username} readOnly hidden />
        <div>
          <label htmlFor={`${id}-current`} className="mb-1 block text-sm font-medium">
            Current password
          </label>
          <input id={`${id}-current`} className="input" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
        </div>
        <div>
          <label htmlFor={`${id}-new`} className="mb-1 block text-sm font-medium">
            New password
          </label>
          <input id={`${id}-new`} className="input" type="password" autoComplete="new-password" aria-describedby={`${id}-hint`} value={next} onChange={(e) => setNext(e.target.value)} />
          <p id={`${id}-hint`} className="mt-1 text-sm text-slate-500">
            At least 8 characters; a few words in a row work well. Every other device you are signed in on is signed out.
          </p>
        </div>
        <ErrorNote error={error} />
        {done && (
          <p role="status" className="rounded-xl bg-teal-50 px-3 py-2 text-sm text-teal-900">
            {done}
          </p>
        )}
        <button className="btn-primary" disabled={busy || !current || !next}>
          {busy ? 'Changing…' : 'Change password'}
        </button>
      </form>
    </section>
  );
}

/** Browsers signed in to this account; sign out the ones you do not use or do not recognise. */
function DevicesCard({ version }: { version: number }) {
  const [sessions, setSessions] = useState<DeviceSession[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () =>
    api.sessions().then(
      (r) => setSessions(r.sessions),
      (e: Error) => setError(e.message),
    );
  useEffect(() => {
    void load();
  }, [version]);

  async function act(key: string, action: () => Promise<unknown>) {
    setBusy(key);
    setError(null);
    try {
      await action();
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const others = sessions?.filter((s) => !s.current).length ?? 0;
  const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  return (
    <section aria-labelledby="devices-h" className="card space-y-3">
      <h2 id="devices-h" className="text-lg font-semibold">
        Signed-in devices
      </h2>
      {sessions && (
        <ul className="divide-y divide-slate-100">
          {sessions.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
              <span className="font-medium">{s.device}</span>
              <span className="text-sm text-slate-500">since {day(s.createdAt)}</span>
              {s.current ? (
                <span className="ml-auto rounded-full bg-teal-50 px-2 py-0.5 text-xs font-semibold text-teal-900">This device</span>
              ) : (
                <button
                  className="tap ml-auto text-sm underline"
                  disabled={busy !== null}
                  onClick={() => act(s.id, () => api.endSession(s.id))}
                  aria-label={`Sign out ${s.device}, signed in since ${day(s.createdAt)}`}
                >
                  Sign out
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <ErrorNote error={error} />
      {others > 0 && (
        <button className="btn-ghost" disabled={busy !== null} onClick={() => act('all', () => api.endOtherSessions())}>
          Sign out everywhere else
        </button>
      )}
    </section>
  );
}

/** Answers saved on this device that have not reached the server yet. */
function DeviceCard() {
  const outbox = useOutbox();
  const waiting = outbox.pending + outbox.dead;
  return (
    <section aria-labelledby="device-h" className="card space-y-2">
      <h2 id="device-h" className="text-lg font-semibold">
        This device
      </h2>
      {waiting === 0 && outbox.held === 0 && <p className="text-slate-600">Every answer from this device has reached the server.</p>}
      {waiting > 0 && (
        <p className="text-slate-600">
          {waiting} {waiting === 1 ? 'answer of yours is' : 'answers of yours are'} saved here and not sent yet.{' '}
          {outbox.dead ? 'Practice shows why they could not be saved.' : 'They are sent as soon as the connection allows.'}
        </p>
      )}
      {outbox.held > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          <p className="flex-1 text-slate-600">
            {outbox.held} {outbox.held === 1 ? 'answer' : 'answers'} from another account {outbox.held === 1 ? 'waits' : 'wait'} here. {outbox.held === 1 ? 'It is' : 'They are'} sent when that account
            signs in on this device again, never under yours.
          </p>
          <button className="btn-ghost" onClick={() => answerOutbox.discardHeld()}>
            Discard {outbox.held === 1 ? 'it' : 'them'}
          </button>
        </div>
      )}
    </section>
  );
}

/**
 * Deleting needs the account's name typed out (and the password, for
 * password accounts): the button stays off until the name matches.
 */
function DeleteCard({ user, onDeleted }: { user: User; onDeleted: () => void }) {
  const { refresh } = useSession();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const word = deleteConfirmWord(user);
  const askPassword = needsPassword(user);
  const ready = confirmMatches(typed, word) && (!askPassword || password.length > 0);
  const label = user.kind === 'guest' ? 'Delete my guest progress' : 'Delete my account';

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      await api.deleteAccount({ confirm: typed, ...(askPassword ? { password } : {}) });
      answerOutbox.forget(user.id);
      onDeleted();
      await refresh();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="delete-h" className="card space-y-3 border-red-200">
      <h2 id="delete-h" className="text-lg font-semibold text-red-800">
        {label}
      </h2>
      <p className="text-slate-600">
        {user.kind === 'guest'
          ? 'Removes your progress, answers, paused words and settings from this site. This cannot be undone.'
          : 'Removes your account, your creator page with every deck and word on it (and what students learned on them), your uploads, progress, answers, paused words and settings. Reports you filed stay for moderators, without your name. This cannot be undone.'}
      </p>
      {!open ? (
        <button className="btn-danger" onClick={() => setOpen(true)}>
          {label}…
        </button>
      ) : (
        <form onSubmit={submit} className="space-y-3">
          <div>
            <label htmlFor={`${id}-confirm`} className="mb-1 block text-sm font-medium">
              Type <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono">{word}</span> to confirm
            </label>
            <input id={`${id}-confirm`} className="input" autoComplete="off" autoCapitalize="none" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} />
          </div>
          {askPassword && (
            <div>
              <label htmlFor={`${id}-password`} className="mb-1 block text-sm font-medium">
                Your password
              </label>
              <input id={`${id}-password`} className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
          )}
          <ErrorNote error={error} />
          <div className="flex flex-wrap gap-2">
            <button className="btn bg-red-700 text-white hover:bg-red-800" disabled={!ready || busy}>
              {busy ? 'Deleting…' : label}
            </button>
            <button type="button" className="btn-ghost" onClick={() => (setOpen(false), setTyped(''), setPassword(''), setError(null))}>
              {user.kind === 'guest' ? 'Keep my progress' : 'Keep my account'}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
