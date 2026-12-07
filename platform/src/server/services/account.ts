/**
 * A learner's rights over their own data: download all of it as one JSON
 * file, and delete the account with everything it owns.
 *
 * Deleting is confirmed twice over: the learner types the account's name,
 * and an account with a password must give it again, so a session left open
 * on a shared computer cannot delete the account. The last admin cannot
 * delete their account, so reports can still be handled.
 */
import { z } from 'zod';
import { confirmMatches, deleteConfirmWord } from '../../core/account';
import type { User } from '../../core/types';
import type { Logger } from '../logger';
import type { AccountExport, AccountStore, MediaStore, RateLimiter, UserStore } from '../ports';
import { verifyPassword } from './auth';
import { parseOrThrow } from './decks';

export class AccountError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 401 | 403 | 404 | 429 = 400,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'AccountError';
  }
}

export const deleteAccountSchema = z.object({
  confirm: z.string().max(200).describe('The account’s username (its display name if it only signs in with Google), or the word "delete" for a guest.'),
  password: z.string().max(200).optional().describe('The account’s password. Required for accounts that sign in with a password.'),
});

/** Downloads per account per hour: the file can be large, and nobody needs more. */
export const EXPORTS_PER_HOUR = 10;
/** Delete attempts per account per 15 minutes, so the password check cannot be used to guess it. */
export const DELETE_TRIES = 10;

export function createAccountService(deps: { accounts: AccountStore; users: UserStore; media: MediaStore; limiter: RateLimiter; log: Logger }) {
  const { accounts, users, media, limiter, log } = deps;

  async function limit(key: string, max: number, windowMs: number, message: string) {
    const hit = await limiter.hit(key, max, windowMs);
    if (!hit.ok) throw new AccountError(message, 429, hit.retryAfterMs);
  }

  return {
    async exportData(user: User): Promise<AccountExport> {
      await limit(`export:${user.id}`, EXPORTS_PER_HOUR, 60 * 60_000, 'You downloaded your data several times in the last hour. Try again later.');
      const data = await accounts.exportData(user.id);
      if (!data) throw new AccountError('This account no longer exists.', 404);
      return data;
    },

    async deleteAccount(user: User, input: unknown): Promise<{ files: number }> {
      const body = parseOrThrow(deleteAccountSchema, input);
      await limit(`delete-account:${user.id}`, DELETE_TRIES, 15 * 60_000, 'Too many tries. Wait a few minutes.');
      const stored = await users.getById(user.id);
      if (!stored) throw new AccountError('This account no longer exists.', 404);

      const word = deleteConfirmWord(stored);
      if (!confirmMatches(body.confirm, word)) throw new AccountError(`Type ${stored.kind === 'member' ? 'your account name' : 'the word'} "${word}" to confirm.`);
      if (stored.passwordHash && !(body.password && (await verifyPassword(body.password, stored.passwordHash)))) throw new AccountError('That password is not right.', 401);
      if (stored.role === 'admin' && (await users.listByRole('admin')).length <= 1) {
        throw new AccountError('You are the only admin. Make another account an admin first (npm run admin promote <username>), so reports can still be handled.', 403);
      }

      const { deleted, mediaIds } = await accounts.deleteAccount(user.id);
      if (!deleted) throw new AccountError('This account no longer exists.', 404);
      let files = 0;
      for (const id of mediaIds) {
        try {
          await media.remove(id);
          files++;
        } catch (err) {
          // The database rows are gone either way; a file left behind holds no account data the site can reach.
          log.warn({ err, mediaId: id }, 'could not remove an upload of a deleted account');
        }
      }
      log.info({ kind: stored.kind, files }, 'account deleted');
      return { files };
    },
  };
}

export type AccountService = ReturnType<typeof createAccountService>;
