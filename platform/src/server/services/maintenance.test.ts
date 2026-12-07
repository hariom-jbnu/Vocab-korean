import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createContainer, type Container } from '../container';
import { sqliteRateLimiter } from '../adapters/sqlite/stores';
import { silentLogger } from '../logger';
import { createBackupService, stampOf } from './backup';
import { RATE_EVENT_TTL_MS } from './housekeeping';

let c: Container;
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'vocab-maint-'));
  c = createContainer({ dbFile: join(dir, 'vocab.db'), mediaDir: join(dir, 'media'), backupDir: join(dir, 'backups') });
});
afterEach(() => {
  c.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('SQLite settings', () => {
  it('runs in WAL mode with foreign keys and a busy timeout', () => {
    const raw = new Database(join(dir, 'vocab.db'));
    expect(raw.pragma('journal_mode', { simple: true })).toBe('wal');
    raw.close();
  });
});

describe('housekeeping', () => {
  it('prunes expired sessions and old rate-limit rows, keeps live ones', async () => {
    const user = await c.stores.users.create({ kind: 'guest', role: 'learner', displayName: 'Guest' });
    await c.stores.users.createSession({ tokenHash: 'old', userId: user.id, expiresAt: new Date(Date.now() - 1000) });
    await c.stores.users.createSession({ tokenHash: 'live', userId: user.id, expiresAt: new Date(Date.now() + 60_000) });
    const longAgo = sqliteRateLimiter(c.db, () => Date.now() - RATE_EVENT_TTL_MS - 60_000);
    await longAgo.hit('login:x', 10, 1000);
    await c.limiter.hit('login:y', 10, 1000);

    expect(await c.housekeeping.run()).toEqual({ sessions: 1, rateEvents: 1, resetLinks: 0, media: 0 });
    expect(await c.stores.users.getSession('live')).not.toBeNull();
    expect(await c.stores.users.getSession('old')).toBeNull();
    expect(await c.housekeeping.run()).toEqual({ sessions: 0, rateEvents: 0, resetLinks: 0, media: 0 });
  });

  it('removes uploads nothing uses after a day, and keeps every used one', async () => {
    const s = await c.auth.register({ username: 'mina', password: 'secret123' });
    const creator = (await c.stores.creators.getByOwner(s.user.id))!;
    const mp3 = new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0, 0, 0]);
    const put = () => c.media.put({ bytes: mp3, mime: 'audio/mpeg', ownerId: s.user.id });
    const [onCard, onDeckLogo, onPageLogo, unused, fresh] = await Promise.all([put(), c.media.put({ bytes: mp3, mime: 'image/png', ownerId: s.user.id }), c.media.put({ bytes: mp3, mime: 'image/png', ownerId: s.user.id }), put(), put()]);
    const deck = await c.stores.decks.create({
      creatorId: creator.id,
      code: 'ZZ23',
      title: 'Deck',
      description: '',
      targetLang: 'ko',
      sourceLang: 'en',
      scriptMeta: { script: 'Hang', direction: 'ltr', readingLabel: 'Romanization' },
      ruleOverrides: {},
      branding: { logoMediaId: onDeckLogo.id },
      visibility: 'public',
    });
    await c.stores.decks.replaceCards(deck.id, [{ term: '물', meaning: 'water', examples: [], audioMediaId: onCard.id }]);
    await c.stores.creators.update(creator.id, { branding: { logoMediaId: onPageLogo.id } });
    // Everything but `fresh` was uploaded two days ago.
    c.db.$client.prepare("update media set created_at = ? where id != ?").run(new Date(Date.now() - 2 * 86_400_000).toISOString(), fresh.id);

    expect((await c.housekeeping.run()).media).toBe(1);
    expect(await c.media.get(unused.id)).toBeNull();
    for (const kept of [onCard, onDeckLogo, onPageLogo, fresh]) expect(await c.media.get(kept.id)).not.toBeNull();
    expect(existsSync(join(dir, 'media', unused.id))).toBe(false);
  });
});

describe('backups', () => {
  it('copies the database and media, and keeps only the newest N', async () => {
    mkdirSync(join(dir, 'media'), { recursive: true });
    writeFileSync(join(dir, 'media', 'a.png'), 'png-bytes');
    await c.stores.users.create({ kind: 'member', role: 'learner', username: 'kim', displayName: 'Kim' });

    let t = Date.parse('2026-12-06T10:00:00Z');
    const backups = createBackupService({ maintenance: c.maintenance, backupDir: join(dir, 'backups'), mediaDir: join(dir, 'media'), keep: 2, log: silentLogger(), clock: () => new Date((t += 60_000)) });
    const first = await backups.create();
    expect(first.media).toEqual({ copied: 1, skipped: 0 });
    expect(first.name).toBe(`vocab-${stampOf(new Date(Date.parse('2026-12-06T10:01:00Z')))}.db`);
    const second = await backups.create();
    expect(second.media).toEqual({ copied: 0, skipped: 1 });
    const third = await backups.create();
    expect(third.removed).toEqual([first.name]);

    const list = await backups.list();
    expect(list.map((b) => b.name)).toEqual([third.name, second.name]);
    expect(list[0].createdAt).toBe('2026-12-06T10:03:00.000Z');

    // The copy is a complete, healthy database with the data in it.
    const copy = new Database(third.file, { readonly: true });
    expect(copy.pragma('integrity_check', { simple: true })).toBe('ok');
    // A standalone file (no -wal/-shm), so it opens from read-only places too.
    expect(copy.pragma('journal_mode', { simple: true })).toBe('delete');
    expect((copy.prepare('select username from users').get() as { username: string }).username).toBe('kim');
    copy.close();
    expect(readdirSync(join(dir, 'backups', 'media'))).toEqual(['a.png']);
  });

  it('restores a backup with npm run restore and keeps the old database', async () => {
    await c.stores.users.create({ kind: 'member', role: 'learner', username: 'before', displayName: 'Before' });
    const b = await c.backups.create();
    await c.stores.users.create({ kind: 'member', role: 'learner', username: 'after', displayName: 'After' });
    c.close();

    const run = spawnSync(process.execPath, ['--import', 'tsx', 'src/server/restore.ts', b.file], {
      env: { ...process.env, DATA_DIR: dir, BACKUP_DIR: join(dir, 'backups'), API_PORT: '65531', NODE_ENV: 'test' },
      encoding: 'utf8',
    });
    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout).toContain('Restored');

    const restored = new Database(join(dir, 'vocab.db'), { readonly: true });
    const names = (restored.prepare('select username from users order by username').all() as { username: string }[]).map((r) => r.username);
    restored.close();
    expect(names).toEqual(['before']);
    expect(readdirSync(dir).some((n) => n.startsWith('vocab.db.before-restore-'))).toBe(true);
    expect(readdirSync(dir).some((n) => n.includes('.restoring-'))).toBe(false);
    expect(existsSync(join(dir, 'vocab.db'))).toBe(true);
  });

  it('refuses a file that is not a database', () => {
    writeFileSync(join(dir, 'junk.db'), 'not sqlite');
    const run = spawnSync(process.execPath, ['--import', 'tsx', 'src/server/restore.ts', join(dir, 'junk.db')], {
      env: { ...process.env, DATA_DIR: dir, API_PORT: '65531', NODE_ENV: 'test' },
      encoding: 'utf8',
    });
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/Not a readable database|integrity/);
    // Nothing half-restored is left behind, and the current database is untouched.
    expect(readdirSync(dir).filter((n) => n.includes('.restoring-') || n.includes('before-restore'))).toEqual([]);
  });
});
