/**
 * A learner's own data: everything about one account in one file, and
 * deleting an account with everything it owns.
 */
import { randomUUID } from 'node:crypto';
import { asc, eq, inArray } from 'drizzle-orm';
import type { AccountExport, AccountStore } from '../../ports';
import type { Db, Sqlite } from './db';
import * as t from './schema';
import { toCard, toCreator, toDeck, toUser } from './stores';

const orUndef = <T>(v: T | null): T | undefined => (v === null ? undefined : v);

export function sqliteAccountStore(db: Db, sqlite: Sqlite): AccountStore {
  /** Of these uploads, the ones no card, deck or creator page uses. */
  const unused = sqlite.prepare(
    `select m.id from media m, json_each(?) ids
     where m.id = ids.value
       and not exists (select 1 from cards c where c.audio_media_id = m.id or c.image_media_id = m.id)
       and not exists (select 1 from decks d where instr(d.branding, m.id) > 0)
       and not exists (select 1 from creators cr where instr(cr.branding, m.id) > 0)`,
  );

  return {
    async exportData(userId) {
      const row = db.select().from(t.users).where(eq(t.users.id, userId)).get();
      if (!row) return null;
      const user = toUser(row);
      const { passwordHash, googleSub, ...account } = user;
      const signsInWith: AccountExport['account']['signsInWith'] = [];
      if (passwordHash) signsInWith.push('password');
      if (googleSub) signsInWith.push('google');

      const creatorRow = db.select().from(t.creators).where(eq(t.creators.ownerUserId, userId)).get();
      const deckRows = creatorRow ? db.select().from(t.decks).where(eq(t.decks.creatorId, creatorRow.id)).orderBy(asc(t.decks.createdAt)).all() : [];
      const decks = deckRows.map((d) => ({
        ...toDeck(d),
        cards: db.select().from(t.cards).where(eq(t.cards.deckId, d.id)).orderBy(asc(t.cards.position)).all().map(toCard),
      }));
      const settings = db.select().from(t.learnerSettings).where(eq(t.learnerSettings.userId, userId)).get();

      return {
        format: 'vocab-platform-account',
        version: 1,
        exportedAt: new Date().toISOString(),
        account: { ...account, signsInWith },
        settings: settings ? { dailyGoal: settings.dailyGoal } : null,
        creator: creatorRow ? toCreator(creatorRow) : null,
        decks,
        progress: db
          .select()
          .from(t.progress)
          .where(eq(t.progress.userId, userId))
          .orderBy(asc(t.progress.deckId), asc(t.progress.cardId), asc(t.progress.skill))
          .all()
          .map(({ deckId, cardId, skill, state, due, updatedAt }) => ({ deckId, cardId, skill, state, due, updatedAt })),
        answers: db
          .select()
          .from(t.attempts)
          .where(eq(t.attempts.userId, userId))
          .orderBy(asc(t.attempts.createdAt), asc(t.attempts.id))
          .all()
          .map((a) => ({ deckId: a.deckId, cardId: a.cardId, skill: a.skill, outcome: a.outcome, grade: a.grade, ms: orUndef(a.ms), at: a.createdAt })),
        paused: db
          .select()
          .from(t.pausedCards)
          .where(eq(t.pausedCards.userId, userId))
          .orderBy(asc(t.pausedCards.pausedAt))
          .all()
          .map(({ cardId, deckId, reason, pausedAt }) => ({ cardId, deckId, reason, pausedAt })),
        reports: db
          .select()
          .from(t.reports)
          .where(eq(t.reports.reporterId, userId))
          .orderBy(asc(t.reports.createdAt))
          .all()
          .map((r) => ({ targetType: r.targetType, targetId: r.targetId, deckId: r.deckId, reason: r.reason, note: orUndef(r.note), status: r.status, createdAt: r.createdAt })),
        media: db
          .select()
          .from(t.media)
          .where(eq(t.media.ownerId, userId))
          .orderBy(asc(t.media.createdAt))
          .all()
          .map((m) => ({ id: m.id, mime: m.mime, size: m.size, url: `/media/${m.id}`, createdAt: m.createdAt })),
        sessions: db
          .select()
          .from(t.sessions)
          .where(eq(t.sessions.userId, userId))
          .orderBy(asc(t.sessions.createdAt))
          .all()
          .map((r) => ({ device: orUndef(r.device), createdAt: r.createdAt, expiresAt: new Date(r.expiresAt).toISOString() })),
        passwordResets: db
          .select()
          .from(t.passwordResets)
          .where(eq(t.passwordResets.userId, userId))
          .orderBy(asc(t.passwordResets.createdAt))
          .all()
          .map((r) => ({ createdAt: r.createdAt, expiresAt: new Date(r.expiresAt).toISOString(), usedAt: orUndef(r.usedAt) })),
      };
    },

    async deleteAccount(userId) {
      return db.transaction((tx) => {
        if (!tx.select({ id: t.users.id }).from(t.users).where(eq(t.users.id, userId)).get()) return { deleted: false, mediaIds: [] };

        // The creator page and its decks. Cards cascade, and with them every
        // learner's progress and paused words on those cards.
        const creator = tx.select().from(t.creators).where(eq(t.creators.ownerUserId, userId)).get();
        if (creator) {
          const deckIds = tx
            .select({ id: t.decks.id })
            .from(t.decks)
            .where(eq(t.decks.creatorId, creator.id))
            .all()
            .map((d) => d.id);
          if (deckIds.length) {
            // Reports about decks that no longer exist have nothing left to judge.
            tx.delete(t.reports).where(inArray(t.reports.deckId, deckIds)).run();
            tx.delete(t.decks).where(inArray(t.decks.id, deckIds)).run();
          }
          tx.delete(t.creators).where(eq(t.creators.id, creator.id)).run();
        }

        // Answers have no foreign key (they are a log), so they go by hand.
        tx.delete(t.attempts).where(eq(t.attempts.userId, userId)).run();
        // Reports this account filed stay for moderators, under an id that leads nowhere.
        // One id for all of them, so two reports from this account still count as one reporter.
        tx.update(t.reports)
          .set({ reporterId: `deleted-${randomUUID()}` })
          .where(eq(t.reports.reporterId, userId))
          .run();

        const owned = tx
          .select({ id: t.media.id })
          .from(t.media)
          .where(eq(t.media.ownerId, userId))
          .all()
          .map((m) => m.id);

        // Sessions, progress, paused words and settings cascade.
        tx.delete(t.users).where(eq(t.users.id, userId)).run();

        const mediaIds = owned.length ? (unused.all(JSON.stringify(owned)) as { id: string }[]).map((r) => r.id) : [];
        return { deleted: true, mediaIds };
      });
    },
  };
}
