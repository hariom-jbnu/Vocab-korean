/**
 * Accounts and sessions: guests, username + password, and Google.
 *
 * - Learners start as guests (no sign-up); a guest who later signs up or
 *   signs in keeps the progress they made as a guest.
 * - Passwords are hashed with scrypt (node:crypto) and a random salt.
 * - A session is a random token in an httpOnly cookie; only its SHA-256 hash
 *   is stored, so a leaked database does not leak live sessions.
 */
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { User } from '../../core/types';
import type { AuthService, CreatorStore, DeviceSession, GoogleProfile, SessionInfo, StoredUser, UserStore } from '../ports';
import { isValidSlug, normalizeSlug, SLUG_MIN } from '../../core/tenant';
import { passwordProblem } from './passwords';

export const SESSION_DAYS = 30;
export const USERNAME_RE = /^[a-z0-9_]{3,24}$/;
export { PASSWORD_MIN } from './passwords';

export class AuthError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 401 | 409 = 400
  ) {
    super(message);
    this.name = 'AuthError';
  }
}

/* ---------------- Passwords ---------------- */

const KEYLEN = 64;
const scryptAsync = (password: string, salt: Buffer) =>
  new Promise<Buffer>((resolve, reject) => scrypt(password, salt, KEYLEN, { N: 16384, r: 8, p: 1 }, (err, key) => (err ? reject(err) : resolve(key))));

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [algo, saltB64, keyB64] = stored.split('$');
  if (algo !== 'scrypt' || !saltB64 || !keyB64) return false;
  const expected = Buffer.from(keyB64, 'base64');
  const actual = await scryptAsync(password, Buffer.from(saltB64, 'base64'));
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/* ---------------- Tokens ---------------- */

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
/** A session's public id: derived from the token hash, so it reveals neither the token nor its hash. */
export const sessionId = (tokenHash: string) => createHash('sha256').update(`session-id:${tokenHash}`).digest('hex').slice(0, 16);

/** Names shown to others: 1 to 60 characters, spaces tidied. */
export const DISPLAY_NAME_MAX = 60;

const publicUser = (u: StoredUser): User => ({ id: u.id, kind: u.kind, role: u.role, username: u.username, displayName: u.displayName, email: u.email, createdAt: u.createdAt });

export function normalizeUsername(input: string): string {
  return input.trim().toLowerCase();
}

/**
 * Every member gets a creator page named after them (ravi -> /@ravi), so
 * anyone can make a deck. A taken or reserved slug gets a number added.
 */
async function ensureCreator(creators: CreatorStore, user: StoredUser): Promise<void> {
  if (await creators.getByOwner(user.id)) return;
  let base = normalizeSlug(user.username ?? user.displayName).slice(0, 24).replace(/-+$/, '');
  if (base.length < SLUG_MIN) base = base ? `teacher-${base}` : 'teacher';
  let slug = base;
  for (let i = 2; !isValidSlug(slug) || (await creators.getBySlug(slug)); i++) {
    slug = i < 1000 ? `${base}-${i}` : `teacher-${randomBytes(4).toString('hex')}`;
  }
  await creators.create({ slug, displayName: user.displayName, ownerUserId: user.id });
}

export function createAuthService(users: UserStore, creators: CreatorStore, clock: () => Date = () => new Date()): AuthService {
  async function issue(user: StoredUser): Promise<SessionInfo> {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(clock().getTime() + SESSION_DAYS * 86_400_000);
    await users.createSession({ tokenHash: hashToken(token), userId: user.id, expiresAt });
    return { user: publicUser(user), token, expiresAt };
  }

  /** A guest signing in to an existing account brings their progress along. */
  async function absorbGuest(currentUserId: string | undefined, account: StoredUser) {
    if (!currentUserId || currentUserId === account.id) return;
    const current = await users.getById(currentUserId);
    if (current?.kind === 'guest') await users.mergeUser(current.id, account.id);
  }

  return {
    async startGuest() {
      const user = await users.create({ kind: 'guest', role: 'learner', displayName: 'Guest' });
      return issue(user);
    },

    async register({ username, password, displayName }, currentUserId, opts = {}) {
      const name = normalizeUsername(username);
      if (!USERNAME_RE.test(name)) throw new AuthError('Usernames are 3 to 24 characters: a to z, 0 to 9 and _.');
      const problem = opts.checkPassword === false ? null : passwordProblem(password, { username: name, displayName });
      if (problem) throw new AuthError(problem);
      if (await users.getByUsername(name)) throw new AuthError('That username is taken.', 409);
      const fields = { kind: 'member' as const, username: name, displayName: displayName?.trim() || name, passwordHash: await hashPassword(password) };

      const current = currentUserId ? await users.getById(currentUserId) : null;
      // A guest becomes the new account in place, so nothing needs copying.
      const user = current?.kind === 'guest' ? await users.update(current.id, fields) : await users.create({ ...fields, role: 'learner' });
      if (!user) throw new AuthError('Could not create the account.');
      await ensureCreator(creators, user);
      return issue(user);
    },

    async login({ username, password }, currentUserId) {
      const user = await users.getByUsername(normalizeUsername(username));
      // Same message either way, so usernames cannot be probed.
      if (!user?.passwordHash || !(await verifyPassword(password, user.passwordHash))) throw new AuthError('Wrong username or password.', 401);
      await absorbGuest(currentUserId, user);
      return issue(user);
    },

    async signInWithGoogle(profile: GoogleProfile, currentUserId) {
      let user = await users.getByGoogleSub(profile.sub);
      if (user) await absorbGuest(currentUserId, user);
      else {
        const fields = { kind: 'member' as const, googleSub: profile.sub, email: profile.email, displayName: profile.name || profile.email || 'Google user' };
        const current = currentUserId ? await users.getById(currentUserId) : null;
        user = current?.kind === 'guest' ? await users.update(current.id, fields) : await users.create({ ...fields, role: 'learner' });
        if (!user) throw new AuthError('Could not create the account.');
      }
      await ensureCreator(creators, user);
      return issue(user);
    },

    async getUser(token) {
      const session = await users.getSession(hashToken(token));
      if (!session) return null;
      if (session.expiresAt.getTime() <= clock().getTime()) {
        await users.deleteSession(hashToken(token));
        return null;
      }
      const user = await users.getById(session.userId);
      return user ? publicUser(user) : null;
    },

    async logout(token) {
      await users.deleteSession(hashToken(token));
    },

    async labelSession(token, device) {
      await users.setSessionDevice(hashToken(token), device.slice(0, 60));
    },

    async sessions(user, token) {
      const mine = hashToken(token);
      const rows = await users.listSessions(user.id, clock());
      const list: DeviceSession[] = rows.map((r) => ({
        id: sessionId(r.tokenHash),
        device: r.device ?? 'Unknown device',
        createdAt: r.createdAt,
        expiresAt: r.expiresAt.toISOString(),
        current: r.tokenHash === mine,
      }));
      return list.sort((a, b) => Number(b.current) - Number(a.current));
    },

    async endSession(user, token, id) {
      const mine = hashToken(token);
      const target = (await users.listSessions(user.id, clock())).find((r) => sessionId(r.tokenHash) === id);
      if (!target || target.tokenHash === mine) return false;
      await users.deleteSession(target.tokenHash);
      return true;
    },

    async endOtherSessions(user, token) {
      return users.deleteSessionsOf(user.id, hashToken(token));
    },

    async changePassword(user, { currentPassword, newPassword }) {
      const stored = await users.getById(user.id);
      if (!stored || stored.kind !== 'member') throw new AuthError('Sign in first.', 401);
      if (!stored.passwordHash) throw new AuthError('This account signs in with Google, so it has no password here.');
      if (!(await verifyPassword(currentPassword, stored.passwordHash))) throw new AuthError('Your current password is not right.', 401);
      if (newPassword === currentPassword) throw new AuthError('That is your current password. Choose a new one.');
      const problem = passwordProblem(newPassword, { username: stored.username, displayName: stored.displayName });
      if (problem) throw new AuthError(problem);
      const updated = await users.update(stored.id, { passwordHash: await hashPassword(newPassword) });
      if (!updated) throw new AuthError('Could not change the password.');
      // Every session ends (a thief's too); this browser gets a fresh one.
      const ended = await users.deleteSessionsOf(stored.id);
      return { session: await issue(updated), ended: Math.max(0, ended - 1) };
    },

    async rename(user, displayName) {
      const name = displayName.replace(/\s+/g, ' ').trim();
      if (user.kind !== 'member') throw new AuthError('Create an account to choose a name.', 401);
      if (!name || name.length > DISPLAY_NAME_MAX) throw new AuthError(`Names are 1 to ${DISPLAY_NAME_MAX} characters.`);
      const updated = await users.update(user.id, { displayName: name });
      if (!updated) throw new AuthError('This account no longer exists.', 401);
      return publicUser(updated);
    },
  };
}
