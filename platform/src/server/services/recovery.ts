/**
 * A way back in for someone who forgot their password, without email.
 *
 * An admin makes a one-time link (on the Admin page, or with
 * `npm run admin -- reset-link <username>`) and hands it over in person or in
 * a message. The design follows OWASP's Forgot Password Cheat Sheet:
 *
 * - The link's secret is 32 random bytes; only its SHA-256 is stored.
 * - It works once, for 24 hours. Making a new link retires the older ones.
 * - The secret travels after `#` in the address, so browsers never send it to
 *   the server in a URL, and it never shows up in access logs or Referer headers.
 * - The new password must pass the same rules as at sign-up.
 * - Setting it ends every session of the account (a thief's too) and signs
 *   nobody in: the learner signs in with the new password as usual.
 * - The link address is built from PUBLIC_URL, never from the request's Host.
 */
import { randomBytes } from 'node:crypto';
import type { Logger } from '../logger';
import type { ResetLinkStore, StoredUser, UserStore } from '../ports';
import { hashPassword, hashToken, normalizeUsername } from './auth';
import { passwordProblem } from './passwords';

export const RESET_LINK_HOURS = 24;
export const RESET_PATH = '/reset-password';
/** Who made a link from the command line (the server's own operator). */
export const COMMAND_LINE = 'command-line';

/** One message for every unusable link, so a stranger learns nothing from trying links. */
export const LINK_UNUSABLE = 'This link has expired or was already used. Ask the person who runs this site for a new one.';

export class RecoveryError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 410 = 400,
  ) {
    super(message);
    this.name = 'RecoveryError';
  }
}

export interface ResetLink {
  username: string;
  displayName: string;
  /** Path with the secret after `#`: /reset-password#... */
  path: string;
  /** The full address, when PUBLIC_URL is set. */
  url?: string;
  expiresAt: string;
}

export interface RecoveryDeps {
  users: UserStore;
  links: ResetLinkStore;
  log: Logger;
  publicUrl?: string;
  clock?: () => Date;
}

/** Secrets are 43 base64url characters; anything far off that is not a link of ours. */
const TOKEN_RE = /^[A-Za-z0-9_-]{20,100}$/;

export function createRecoveryService({ users, links, log, publicUrl, clock = () => new Date() }: RecoveryDeps) {
  async function usableLink(token: string) {
    if (!TOKEN_RE.test(token)) throw new RecoveryError(LINK_UNUSABLE, 410);
    const link = await links.get(hashToken(token));
    if (!link || link.usedAt || link.expiresAt.getTime() <= clock().getTime()) throw new RecoveryError(LINK_UNUSABLE, 410);
    const user = await users.getById(link.userId);
    if (!user?.username || !user.passwordHash) throw new RecoveryError(LINK_UNUSABLE, 410);
    return { link, user: user as StoredUser & { username: string } };
  }

  return {
    /** Make a link for an account. `by` is the admin's account id, or COMMAND_LINE. */
    async makeLink(by: string, rawUsername: string): Promise<ResetLink> {
      const username = normalizeUsername(rawUsername);
      const user = username ? await users.getByUsername(username) : null;
      if (!user || user.kind !== 'member') throw new RecoveryError(`No account has the username "${username}".`, 404);
      if (!user.passwordHash) throw new RecoveryError(`${username} signs in with Google, so there is no password to reset.`);

      const token = randomBytes(32).toString('base64url');
      const expiresAt = new Date(clock().getTime() + RESET_LINK_HOURS * 3_600_000);
      await links.create({ tokenHash: hashToken(token), userId: user.id, createdBy: by, expiresAt });
      log.info({ userId: user.id, by }, 'password reset link made');

      const path = `${RESET_PATH}#${token}`;
      return { username, displayName: user.displayName, path, url: publicUrl ? new URL(path, publicUrl).href : undefined, expiresAt: expiresAt.toISOString() };
    },

    /** Whose link this is, so the page can greet them. Throws for an unusable link. */
    async check(token: string): Promise<{ username: string; displayName: string; expiresAt: string }> {
      const { link, user } = await usableLink(token);
      return { username: user.username, displayName: user.displayName, expiresAt: link.expiresAt.toISOString() };
    },

    /** Set a new password with a link. Every session of the account ends; nobody is signed in. */
    async redeem(token: string, password: string): Promise<{ username: string; sessionsEnded: number }> {
      const { link, user } = await usableLink(token);
      const problem = passwordProblem(password, { username: user.username, displayName: user.displayName });
      if (problem) throw new RecoveryError(problem);
      const done = await links.redeem(link.tokenHash, await hashPassword(password), clock());
      // Another request used the link while the password was being hashed.
      if (!done) throw new RecoveryError(LINK_UNUSABLE, 410);
      log.info({ userId: user.id, sessionsEnded: done.sessionsEnded }, 'password set with a reset link');
      return { username: user.username, sessionsEnded: done.sessionsEnded };
    },
  };
}

export type RecoveryService = ReturnType<typeof createRecoveryService>;
