import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createContainer, type Container } from '../container';
import { adminCommand } from './admins';
import { findAppRoot, MIGRATIONS_DIR, WEB_DIR } from '../paths';

let c: Container;
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'vocab-admin-'));
  c = createContainer({ dbFile: ':memory:', mediaDir: join(dir, 'media') });
});
afterEach(() => {
  c.close();
  rmSync(dir, { recursive: true, force: true });
});

const run = (...args: string[]) => adminCommand(c.stores.users, args);

describe('admin command', () => {
  it('promotes, lists and demotes members', async () => {
    await c.auth.register({ username: 'mina', password: 'secret123' });
    await c.auth.register({ username: 'joon', password: 'secret123' });

    expect((await run('list')).lines[0]).toMatch(/No admins yet/);
    expect(await run('promote', ' Mina ')).toMatchObject({ ok: true, lines: [expect.stringMatching(/mina is now an admin/)] });
    expect((await c.stores.users.getByUsername('mina'))?.role).toBe('admin');
    expect((await run('promote', 'mina')).lines[0]).toMatch(/already an admin/);

    // The last admin cannot be demoted: someone must be able to handle reports.
    expect(await run('demote', 'mina')).toMatchObject({ ok: false, lines: [expect.stringMatching(/only admin/)] });
    await run('promote', 'joon');
    const listed = await run('list');
    expect(listed.lines.map((l) => l.split(' ')[0])).toEqual(['mina', 'joon']);
    expect(await run('demote', 'mina')).toMatchObject({ ok: true });
    expect((await c.stores.users.getByUsername('mina'))?.role).toBe('learner');
    expect((await run('demote', 'mina')).lines[0]).toMatch(/not an admin/);
  });

  it('refuses unknown accounts, guests and bad commands', async () => {
    expect(await run('promote', 'nobody')).toMatchObject({ ok: false, lines: [expect.stringMatching(/No account called "nobody"/)] });
    expect((await run('promote')).ok).toBe(false);
    expect((await run('frobnicate')).lines[0]).toBe('Usage:');
    expect((await run()).ok).toBe(false);
    const guest = await c.auth.startGuest();
    await c.stores.users.update(guest.user.id, { username: 'visitor' });
    expect(await run('promote', 'visitor')).toMatchObject({ ok: false, lines: [expect.stringMatching(/guest/)] });
  });
});

describe('app paths', () => {
  it('finds the platform folder from source and from a bundle folder', () => {
    const root = findAppRoot(join(__dirname, '..'));
    expect(root).toBeTruthy();
    expect(findAppRoot(join(root!, 'dist', 'server'))).toBe(root);
    expect(MIGRATIONS_DIR).toBe(join(root!, 'drizzle'));
    expect(WEB_DIR).toBe(join(root!, 'dist', 'web'));
    expect(findAppRoot('/')).toBeNull();
  });
});
