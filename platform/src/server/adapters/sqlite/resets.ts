/**
 * Password reset links in SQLite. Using a link, setting the password and
 * ending the account's sessions happen in one transaction, so a link can never
 * be used twice, even by two requests at the same moment.
 */
import { and, desc, eq, gt, isNotNull, isNull, lt, or } from 'drizzle-orm';
import type { ResetLinkStore, StoredResetLink } from '../../ports';
import type { Db } from './db';
import * as t from './schema';

const toLink = (r: typeof t.passwordResets.$inferSelect): StoredResetLink => ({
  tokenHash: r.tokenHash,
  userId: r.userId,
  createdBy: r.createdBy,
  createdAt: r.createdAt,
  expiresAt: new Date(r.expiresAt),
  usedAt: r.usedAt,
});

export function sqliteResetLinkStore(db: Db, clock: () => Date = () => new Date()): ResetLinkStore {
  return {
    async create(link) {
      db.transaction((tx) => {
        tx.delete(t.passwordResets)
          .where(and(eq(t.passwordResets.userId, link.userId), isNull(t.passwordResets.usedAt)))
          .run();
        tx.insert(t.passwordResets).values({ tokenHash: link.tokenHash, userId: link.userId, createdBy: link.createdBy, createdAt: clock().toISOString(), expiresAt: link.expiresAt.getTime() }).run();
      });
    },

    async get(tokenHash) {
      const row = db.select().from(t.passwordResets).where(eq(t.passwordResets.tokenHash, tokenHash)).get();
      return row ? toLink(row) : null;
    },

    async redeem(tokenHash, passwordHash, now) {
      return db.transaction((tx) => {
        const used = tx
          .update(t.passwordResets)
          .set({ usedAt: now.toISOString() })
          .where(and(eq(t.passwordResets.tokenHash, tokenHash), isNull(t.passwordResets.usedAt), gt(t.passwordResets.expiresAt, now.getTime())))
          .returning({ userId: t.passwordResets.userId })
          .get();
        if (!used) return null;
        tx.update(t.users).set({ passwordHash }).where(eq(t.users.id, used.userId)).run();
        const sessionsEnded = tx.delete(t.sessions).where(eq(t.sessions.userId, used.userId)).run().changes;
        // Any other link made for this account is spent too.
        tx.delete(t.passwordResets)
          .where(and(eq(t.passwordResets.userId, used.userId), isNull(t.passwordResets.usedAt)))
          .run();
        return { userId: used.userId, sessionsEnded };
      });
    },

    async listOf(userId) {
      return db.select().from(t.passwordResets).where(eq(t.passwordResets.userId, userId)).orderBy(desc(t.passwordResets.createdAt)).all().map(toLink);
    },

    async prune(before) {
      return db
        .delete(t.passwordResets)
        .where(or(lt(t.passwordResets.expiresAt, before.getTime()), and(isNotNull(t.passwordResets.usedAt), lt(t.passwordResets.usedAt, before.toISOString()))))
        .run().changes;
    },
  };
}
