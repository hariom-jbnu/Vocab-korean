/**
 * An outbox for answers: every answer is saved locally first, then sent.
 * A dropped connection, a closed laptop or a server restart never loses an
 * answer; it is sent again later. Each item carries an idempotency key, so
 * the server stores an answer once even if it arrives twice.
 *
 * Retry policy (see RESEARCH.md, "Offline-tolerant answers"):
 * - network errors, 408, 429 and 5xx are retried with exponential backoff and jitter;
 * - other 4xx answers will never succeed: the item becomes a dead letter,
 *   kept (not deleted) and shown, so nothing disappears silently.
 *
 * Shared devices: each answer is tagged with the account that gave it, and
 * only the signed-in account's answers are sent. Answers of another account
 * wait on the device ("held") until that account signs in here again. A
 * guest who signs in brings their answers along, as the server brings their
 * progress along. The server double-checks the tag (see SendResult).
 *
 * Storage, sending and time are injected, so this runs in tests without a browser.
 */

/** Who is signed in on this device. */
export interface OutboxOwner {
  id: string;
  guest: boolean;
}

export interface OutboxItem<T> {
  id: string;
  body: T;
  createdAt: number;
  tries: number;
  nextAt: number;
  status: 'pending' | 'dead';
  lastError?: string;
  /** The account that gave the answer. Missing when no account was known yet: it goes to whoever is signed in. */
  owner?: string;
}

export interface OutboxStorage {
  load(): string | null;
  save(value: string): void;
}

/**
 * The result of one send: an HTTP status, or 0 for a network failure.
 * `otherAccount` means the server is signed in as someone other than the
 * answer's owner: the answer waits (it is not dead) and the page should
 * find out who is signed in now.
 */
export type SendResult = { status: number; error?: string; otherAccount?: boolean };

export interface OutboxOptions<T> {
  storage: OutboxStorage;
  send: (item: OutboxItem<T>) => Promise<SendResult>;
  now?: () => number;
  random?: () => number;
  newId?: () => string;
  /** Cap on stored items; the oldest pending items are kept, the newest dropped past it. */
  maxItems?: number;
  /** Called when the server says another account is signed in (see SendResult). */
  onOtherAccount?: () => void;
}

export const BASE_DELAY_MS = 1_000;
export const MAX_DELAY_MS = 5 * 60_000;

/** Exponential backoff with full jitter: 0..min(max, base * 2^tries). */
export function retryDelay(tries: number, random: () => number = Math.random): number {
  const cap = Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** Math.min(tries, 20));
  return Math.round(cap / 2 + (random() * cap) / 2);
}

/** What to do after a send. */
export function classify(status: number): 'done' | 'retry' | 'dead' {
  if (status >= 200 && status < 300) return 'done';
  if (status === 0 || status === 408 || status === 429 || status >= 500) return 'retry';
  return 'dead';
}

export interface OutboxState {
  /** Waiting to be sent, for the signed-in account. */
  pending: number;
  /** Refused for good, for the signed-in account. */
  dead: number;
  /** Answers of other accounts, waiting on this device until they sign in here again. */
  held: number;
  sending: boolean;
  lastError?: string;
}

interface Stored<T> {
  owner: OutboxOwner | null;
  items: OutboxItem<T>[];
}

const isItem = <T>(x: unknown): x is OutboxItem<T> => !!x && typeof x === 'object' && typeof (x as OutboxItem<T>).id === 'string';
const isOwner = (x: unknown): x is OutboxOwner => !!x && typeof x === 'object' && typeof (x as OutboxOwner).id === 'string' && typeof (x as OutboxOwner).guest === 'boolean';

export class Outbox<T> {
  private items: OutboxItem<T>[] = [];
  private owner: OutboxOwner | null = null;
  private flushing: Promise<void> | null = null;
  private listeners = new Set<(s: OutboxState) => void>();
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly newId: () => string;
  private readonly maxItems: number;

  constructor(private readonly opts: OutboxOptions<T>) {
    this.now = opts.now ?? Date.now;
    this.random = opts.random ?? Math.random;
    this.newId = opts.newId ?? (() => globalThis.crypto.randomUUID());
    this.maxItems = opts.maxItems ?? 5_000;
    try {
      const raw = opts.storage.load();
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      // Version 1 stored a bare list of items; version 2 stores { owner, items }.
      const list: unknown = Array.isArray(parsed) ? parsed : (parsed as Partial<Stored<T>> | null)?.items;
      if (Array.isArray(list)) this.items = list.filter(isItem<T>);
      const owner = Array.isArray(parsed) ? null : (parsed as Partial<Stored<T>> | null)?.owner;
      this.owner = isOwner(owner) ? owner : null;
    } catch {
      this.items = []; // unreadable storage: start empty rather than crash the page
    }
  }

  /** True for answers the signed-in account may send: its own, and those given before any account was known. */
  private mine(item: OutboxItem<T>): boolean {
    return !item.owner || item.owner === this.owner?.id;
  }

  state(): OutboxState {
    const mine = this.items.filter((i) => this.mine(i));
    const last = [...mine].reverse().find((i) => i.lastError);
    return {
      pending: mine.filter((i) => i.status === 'pending').length,
      dead: mine.filter((i) => i.status === 'dead').length,
      held: this.items.length - mine.length,
      sending: !!this.flushing,
      lastError: last?.lastError,
    };
  }

  /** Who is signed in now (null: nobody). */
  currentOwner(): OutboxOwner | null {
    return this.owner;
  }

  /**
   * Tell the outbox who is signed in. Call it whenever that may have changed
   * (page load, sign-in, sign-out). A guest who becomes an account (signs in
   * or signs up without signing out first) hands their answers to it, the way
   * the server merges a guest's progress into the account.
   */
  setOwner(next: OutboxOwner | null): void {
    const prev = this.owner;
    if (prev?.id === next?.id && prev?.guest === next?.guest) return;
    if (prev?.guest && next && next.id !== prev.id) for (const i of this.items) if (i.owner === prev.id) i.owner = next.id;
    this.owner = next ? { id: next.id, guest: next.guest } : null;
    this.changed();
  }

  list(): readonly OutboxItem<T>[] {
    return this.items;
  }

  subscribe(fn: (s: OutboxState) => void): () => void {
    this.listeners.add(fn);
    fn(this.state());
    return () => this.listeners.delete(fn);
  }

  private changed() {
    try {
      const stored: Stored<T> = { owner: this.owner, items: this.items };
      this.opts.storage.save(JSON.stringify(stored));
    } catch {
      // Storage full or blocked: keep going in memory.
    }
    const s = this.state();
    for (const fn of this.listeners) fn(s);
  }

  /** Save an answer locally; returns its id (the idempotency key). Call flush() to send. */
  add(body: T): string {
    const id = this.newId();
    if (this.items.length >= this.maxItems) return id;
    this.items.push({ id, body, createdAt: this.now(), tries: 0, nextAt: 0, status: 'pending', ...(this.owner ? { owner: this.owner.id } : {}) });
    this.changed();
    return id;
  }

  /** Send everything that is due, oldest first. Only one flush runs at a time. */
  flush(opts: { force?: boolean } = {}): Promise<void> {
    if (this.flushing) return this.flushing;
    this.flushing = this.run(!!opts.force).finally(() => {
      this.flushing = null;
      this.changed();
    });
    this.changed();
    return this.flushing;
  }

  private async run(force: boolean) {
    for (const item of [...this.items]) {
      // Another account's answers wait for it; they never hold up this account's.
      if (item.status !== 'pending' || !this.mine(item)) continue;
      // Strict first-in, first-out: while the oldest answer waits out its backoff, newer ones wait too.
      if (!force && item.nextAt > this.now()) break;
      let result: SendResult;
      try {
        result = await this.opts.send(item);
      } catch (e) {
        result = { status: 0, error: (e as Error).message };
      }
      // Signed in as someone else than we thought: wait (never dead), and let the page find out who.
      const verdict = result.otherAccount ? 'retry' : classify(result.status);
      if (verdict === 'done') {
        this.items = this.items.filter((i) => i.id !== item.id);
      } else {
        item.tries += 1;
        item.lastError = result.error ?? `HTTP ${result.status}`;
        if (verdict === 'dead') item.status = 'dead';
        else item.nextAt = this.now() + retryDelay(item.tries, this.random);
      }
      this.changed();
      if (result.otherAccount) this.opts.onOtherAccount?.();
      // The connection is down (or the account changed): stop here and keep the order for the next try.
      if (verdict === 'retry') break;
    }
  }

  /** When the next pending item may be sent (ms from now), or null if nothing waits. */
  nextDueIn(): number | null {
    const next = this.items.filter((i) => i.status === 'pending' && this.mine(i)).map((i) => i.nextAt);
    return next.length ? Math.max(0, Math.min(...next) - this.now()) : null;
  }

  /** Put dead letters back in the queue (after the cause is fixed, e.g. signing in again). */
  retryDead(): void {
    for (const i of this.items) if (i.status === 'dead' && this.mine(i)) Object.assign(i, { status: 'pending', nextAt: 0 });
    this.changed();
  }

  /** Remove dead letters the learner chose to discard. */
  discardDead(): void {
    this.items = this.items.filter((i) => i.status !== 'dead' || !this.mine(i));
    this.changed();
  }

  /** Remove answers of other accounts that wait on this device (the learner chose to). */
  discardHeld(): void {
    this.items = this.items.filter((i) => this.mine(i));
    this.changed();
  }

  /** Remove every answer of one account (it was deleted). */
  forget(ownerId: string): void {
    this.items = this.items.filter((i) => i.owner !== ownerId);
    this.changed();
  }
}
