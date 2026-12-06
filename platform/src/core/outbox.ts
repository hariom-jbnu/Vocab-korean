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
 * Storage, sending and time are injected, so this runs in tests without a browser.
 */

export interface OutboxItem<T> {
  id: string;
  body: T;
  createdAt: number;
  tries: number;
  nextAt: number;
  status: 'pending' | 'dead';
  lastError?: string;
}

export interface OutboxStorage {
  load(): string | null;
  save(value: string): void;
}

/** The result of one send: an HTTP status, or 0 for a network failure. */
export type SendResult = { status: number; error?: string };

export interface OutboxOptions<T> {
  storage: OutboxStorage;
  send: (item: OutboxItem<T>) => Promise<SendResult>;
  now?: () => number;
  random?: () => number;
  newId?: () => string;
  /** Cap on stored items; the oldest pending items are kept, the newest dropped past it. */
  maxItems?: number;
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
  pending: number;
  dead: number;
  sending: boolean;
  lastError?: string;
}

export class Outbox<T> {
  private items: OutboxItem<T>[] = [];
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
      if (Array.isArray(parsed)) this.items = parsed.filter((x): x is OutboxItem<T> => !!x && typeof x === 'object' && typeof (x as OutboxItem<T>).id === 'string');
    } catch {
      this.items = []; // unreadable storage: start empty rather than crash the page
    }
  }

  state(): OutboxState {
    const last = [...this.items].reverse().find((i) => i.lastError);
    return { pending: this.items.filter((i) => i.status === 'pending').length, dead: this.items.filter((i) => i.status === 'dead').length, sending: !!this.flushing, lastError: last?.lastError };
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
      this.opts.storage.save(JSON.stringify(this.items));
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
    this.items.push({ id, body, createdAt: this.now(), tries: 0, nextAt: 0, status: 'pending' });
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
      if (item.status !== 'pending') continue;
      // Strict first-in, first-out: while the oldest answer waits out its backoff, newer ones wait too.
      if (!force && item.nextAt > this.now()) break;
      let result: SendResult;
      try {
        result = await this.opts.send(item);
      } catch (e) {
        result = { status: 0, error: (e as Error).message };
      }
      const verdict = classify(result.status);
      if (verdict === 'done') {
        this.items = this.items.filter((i) => i.id !== item.id);
      } else {
        item.tries += 1;
        item.lastError = result.error ?? `HTTP ${result.status}`;
        if (verdict === 'dead') item.status = 'dead';
        else item.nextAt = this.now() + retryDelay(item.tries, this.random);
      }
      this.changed();
      // The connection is down: stop here and keep the order for the next try.
      if (verdict === 'retry') break;
    }
  }

  /** When the next pending item may be sent (ms from now), or null if nothing waits. */
  nextDueIn(): number | null {
    const next = this.items.filter((i) => i.status === 'pending').map((i) => i.nextAt);
    return next.length ? Math.max(0, Math.min(...next) - this.now()) : null;
  }

  /** Put dead letters back in the queue (after the cause is fixed, e.g. signing in again). */
  retryDead(): void {
    for (const i of this.items) if (i.status === 'dead') Object.assign(i, { status: 'pending', nextAt: 0 });
    this.changed();
  }

  /** Remove dead letters the learner chose to discard. */
  discardDead(): void {
    this.items = this.items.filter((i) => i.status !== 'dead');
    this.changed();
  }
}
