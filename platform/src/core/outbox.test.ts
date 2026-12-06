import { describe, expect, it } from 'vitest';
import { classify, Outbox, retryDelay, MAX_DELAY_MS, type OutboxItem, type SendResult } from './outbox';

function memoryStorage(initial: string | null = null) {
  let value = initial;
  return { load: () => value, save: (v: string) => void (value = v), peek: () => value };
}

function setup(responses: (SendResult | Error)[]) {
  let t = 1_000_000;
  let n = 0;
  const sent: OutboxItem<{ q: number }>[] = [];
  const storage = memoryStorage();
  const box = new Outbox<{ q: number }>({
    storage,
    now: () => t,
    random: () => 0.5,
    newId: () => `id-${++n}`,
    send: async (item) => {
      sent.push(structuredClone(item));
      const r = responses.shift() ?? { status: 200 };
      if (r instanceof Error) throw r;
      return r;
    },
  });
  return { box, sent, storage, advance: (ms: number) => (t += ms) };
}

describe('retry policy', () => {
  it('retries network errors, timeouts, rate limits and server errors; gives up on other 4xx', () => {
    expect([200, 204].map(classify)).toEqual(['done', 'done']);
    expect([0, 408, 429, 500, 503].map(classify)).toEqual(['retry', 'retry', 'retry', 'retry', 'retry']);
    expect([400, 401, 403, 404, 413].map(classify)).toEqual(['dead', 'dead', 'dead', 'dead', 'dead']);
  });

  it('backs off exponentially with jitter, up to five minutes', () => {
    expect(retryDelay(1, () => 0)).toBe(1000);
    expect(retryDelay(1, () => 1)).toBe(2000);
    expect(retryDelay(3, () => 0.5)).toBe(6000);
    expect(retryDelay(40, () => 1)).toBe(MAX_DELAY_MS);
  });
});

describe('outbox', () => {
  it('sends answers in order with their ids and forgets them once saved', async () => {
    const { box, sent, storage } = setup([]);
    box.add({ q: 1 });
    box.add({ q: 2 });
    expect(box.state().pending).toBe(2);
    await box.flush();
    expect(sent.map((s) => [s.id, s.body.q])).toEqual([
      ['id-1', 1],
      ['id-2', 2],
    ]);
    expect(box.state()).toMatchObject({ pending: 0, dead: 0 });
    expect(storage.peek()).toBe('[]');
  });

  it('keeps answers through a dropped connection and sends them later, oldest first', async () => {
    const { box, sent, advance } = setup([new Error('Failed to fetch'), { status: 503 }, { status: 200 }, { status: 200 }]);
    box.add({ q: 1 });
    box.add({ q: 2 });
    await box.flush();
    // The first failure stops the run, so the order is kept.
    expect(sent.map((s) => s.body.q)).toEqual([1]);
    expect(box.state()).toMatchObject({ pending: 2, lastError: 'Failed to fetch' });
    // Not due yet: nothing is sent.
    await box.flush();
    expect(sent).toHaveLength(1);
    advance(1500);
    await box.flush(); // 503: retry again later
    expect(box.list()[0].tries).toBe(2);
    advance(10_000);
    await box.flush();
    expect(sent.map((s) => s.id)).toEqual(['id-1', 'id-1', 'id-1', 'id-2']);
    expect(box.state().pending).toBe(0);
  });

  it('turns answers the server will never take into dead letters, and keeps the rest moving', async () => {
    const { box } = setup([{ status: 404, error: 'Card not found.' }, { status: 200 }]);
    box.add({ q: 1 });
    box.add({ q: 2 });
    await box.flush();
    expect(box.state()).toMatchObject({ pending: 0, dead: 1, lastError: 'Card not found.' });
    box.retryDead();
    expect(box.state()).toMatchObject({ pending: 1, dead: 0 });
    box.discardDead();
    expect(box.list()).toHaveLength(1);
  });

  it('survives a reload: items come back from storage', async () => {
    const { box, storage } = setup([new Error('offline')]);
    box.add({ q: 7 });
    await box.flush();
    const reloaded = new Outbox<{ q: number }>({ storage, send: async () => ({ status: 200 }), now: () => Number.MAX_SAFE_INTEGER });
    expect(reloaded.state().pending).toBe(1);
    await reloaded.flush();
    expect(reloaded.state().pending).toBe(0);
  });

  it('runs one flush at a time and ignores unreadable storage', async () => {
    const { box, sent } = setup([]);
    box.add({ q: 1 });
    await Promise.all([box.flush(), box.flush(), box.flush()]);
    expect(sent).toHaveLength(1);
    const broken = new Outbox({ storage: { load: () => '{not json', save: () => {} }, send: async () => ({ status: 200 }) });
    expect(broken.state().pending).toBe(0);
  });

  it('force sends items that are still waiting for their backoff', async () => {
    const { box, sent } = setup([{ status: 0 }, { status: 200 }]);
    box.add({ q: 1 });
    await box.flush();
    await box.flush({ force: true });
    expect(sent).toHaveLength(2);
    expect(box.state().pending).toBe(0);
  });
});
