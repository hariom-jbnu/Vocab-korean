/**
 * The browser's answer outbox (see core/outbox.ts): answers go to
 * localStorage first and are sent from there, so they survive a dropped
 * connection, a reload or a closed laptop.
 */
import { useEffect, useState } from 'react';
import { Outbox, type OutboxState } from '../core/outbox';
import type { SkillMode, User } from '../core/types';

export interface AnswerBody {
  deckId: string;
  cardId: string;
  skill: SkillMode;
  grade: number;
  outcome: string;
  ms?: number;
  /** When the learner answered (ISO), so a late send keeps the real time. */
  at: string;
}

const KEY = 'vp_outbox_v1';

const storage = {
  load: () => {
    try {
      return localStorage.getItem(KEY);
    } catch {
      return null;
    }
  },
  save: (v: string) => localStorage.setItem(KEY, v),
};

export const answerOutbox = new Outbox<AnswerBody>({
  storage,
  async send(item) {
    try {
      const res = await fetch('/api/progress', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        // forUser: the server refuses the answer if this browser is now signed in as someone else.
        body: JSON.stringify({ ...item.body, clientId: item.id, ...(item.owner ? { forUser: item.owner } : {}) }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
      return { status: res.status, error: res.ok ? undefined : (data.error ?? `HTTP ${res.status}`), otherAccount: res.status === 409 && data.code === 'other-account' };
    } catch (e) {
      return { status: 0, error: navigator.onLine === false ? 'You are offline.' : (e as Error).message };
    }
  },
  // Someone else signed in (in another tab, say): find out who, then send what is theirs.
  onOtherAccount: () => void syncOwner(),
});

/** Ask the server who is signed in and tell the outbox. */
async function syncOwner() {
  try {
    const res = await fetch('/api/me', { credentials: 'same-origin' });
    if (!res.ok) return;
    const { user } = (await res.json()) as { user: User | null };
    setOutboxOwner(user);
  } catch {
    // Offline: the next flush tries again.
  }
}

/**
 * Tell the outbox who is signed in now, and send what is theirs. The page
 * calls this once it knows (on load, after signing in or out); nothing is
 * sent before, so a page opened after an account switch never sends the
 * previous account's answers under the new one.
 */
export function setOutboxOwner(user: Pick<User, 'id' | 'kind'> | null) {
  const before = answerOutbox.currentOwner()?.id;
  answerOutbox.setOwner(user ? { id: user.id, guest: user.kind === 'guest' } : null);
  void answerOutbox.flush({ force: user?.id !== before }).then(schedule);
}

/** Save an answer and try to send it at once. */
export function sendAnswer(body: Omit<AnswerBody, 'at'>) {
  answerOutbox.add({ ...body, at: new Date().toISOString() });
  void answerOutbox.flush();
}

// Try again when the connection comes back, when the tab is shown again, and on a timer while answers wait.
let timer: ReturnType<typeof setTimeout> | undefined;
function schedule() {
  clearTimeout(timer);
  const due = answerOutbox.nextDueIn();
  if (due === null) return;
  timer = setTimeout(() => void answerOutbox.flush().then(schedule), Math.max(1000, due));
}
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => void answerOutbox.flush({ force: true }).then(schedule));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void answerOutbox.flush().then(schedule);
  });
  answerOutbox.subscribe(() => {
    if (!answerOutbox.state().sending) schedule();
  });
}

export function useOutbox(): OutboxState {
  const [state, setState] = useState<OutboxState>(answerOutbox.state());
  useEffect(() => answerOutbox.subscribe(setState), []);
  return state;
}
