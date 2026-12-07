/**
 * SQLite implementations of the store ports. Each function returns a plain
 * object that satisfies one interface from ports.ts.
 */
import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { and, asc, count, desc, eq, gt, gte, inArray, lt, ne, sql } from 'drizzle-orm';
import type { Card, Creator, Deck, Report, SkillMode } from '../../../core/types';
import { SKILL_MODES } from '../../../core/types';
import type { CreatorStore, DeckStore, LearnerSettings, MaintenanceStore, ProgressStore, RateLimiter, ReportStore, SettingsStore, StoredUser, UserStore } from '../../ports';
import { DuplicateCodeError } from '../../ports';
import { statSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { Db, Sqlite } from './db';
import * as t from './schema';
import { sqliteResetLinkStore } from './resets';

const now = () => new Date().toISOString();
const orUndef = <T>(v: T | null): T | undefined => (v === null ? undefined : v);

const isUniqueViolation = (e: unknown, index: string) => e instanceof Error && /UNIQUE constraint failed/.test(e.message) && e.message.includes(index);

/* ---------------- Decks and cards ---------------- */

export function toDeck(r: typeof t.decks.$inferSelect): Deck {
  return {
    id: r.id,
    creatorId: r.creatorId,
    code: r.code,
    title: r.title,
    description: r.description,
    targetLang: r.targetLang,
    sourceLang: r.sourceLang,
    altLang: orUndef(r.altLang),
    scriptMeta: r.scriptMeta,
    ruleOverrides: r.ruleOverrides,
    branding: r.branding,
    visibility: r.visibility,
    moderationStatus: r.moderationStatus,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

export function toCard(r: typeof t.cards.$inferSelect): Card {
  return {
    id: r.id,
    deckId: r.deckId,
    position: r.position,
    term: r.term,
    reading: orUndef(r.reading),
    meaning: r.meaning,
    meaningAlt: orUndef(r.meaningAlt),
    pos: orUndef(r.pos),
    topic: orUndef(r.topic),
    examples: r.examples,
    audioMediaId: orUndef(r.audioMediaId),
    imageMediaId: orUndef(r.imageMediaId),
    writingPrompt: orUndef(r.writingPrompt),
    moderationStatus: r.moderationStatus,
  };
}

export function sqliteDeckStore(db: Db): DeckStore {
  return {
    async create(input) {
      const ts = now();
      const row = { ...input, id: randomUUID(), altLang: input.altLang ?? null, moderationStatus: input.moderationStatus ?? 'active', createdAt: ts, updatedAt: ts };
      try {
        db.insert(t.decks).values(row).run();
      } catch (e) {
        if (isUniqueViolation(e, 'decks.code')) throw new DuplicateCodeError(input.code);
        throw e;
      }
      return toDeck(row as typeof t.decks.$inferSelect);
    },
    async getById(id) {
      const r = db.select().from(t.decks).where(eq(t.decks.id, id)).get();
      return r ? toDeck(r) : null;
    },
    async getByCode(code) {
      const r = db.select().from(t.decks).where(eq(t.decks.code, code)).get();
      return r ? toDeck(r) : null;
    },
    async codeExists(code) {
      return !!db.select({ id: t.decks.id }).from(t.decks).where(eq(t.decks.code, code)).get();
    },
    async listByCreator(creatorId, opts = {}) {
      const conds = [eq(t.decks.creatorId, creatorId)];
      if (opts.visibility) conds.push(eq(t.decks.visibility, opts.visibility));
      if (!opts.includeHidden) conds.push(ne(t.decks.moderationStatus, 'hidden'));
      return db
        .select()
        .from(t.decks)
        .where(and(...conds))
        .orderBy(asc(t.decks.createdAt))
        .all()
        .map(toDeck);
    },
    async update(id, patch) {
      const set: Partial<typeof t.decks.$inferInsert> = { ...patch, updatedAt: now() };
      if ('altLang' in patch) set.altLang = patch.altLang ?? null;
      db.update(t.decks).set(set).where(eq(t.decks.id, id)).run();
      return this.getById(id);
    },
    async delete(id) {
      db.delete(t.decks).where(eq(t.decks.id, id)).run();
    },
    async listCards(deckId, opts = {}) {
      const conds = [eq(t.cards.deckId, deckId)];
      if (!opts.includeHidden) conds.push(ne(t.cards.moderationStatus, 'hidden'));
      return db
        .select()
        .from(t.cards)
        .where(and(...conds))
        .orderBy(asc(t.cards.position))
        .all()
        .map(toCard);
    },
    async getCard(id) {
      const r = db.select().from(t.cards).where(eq(t.cards.id, id)).get();
      return r ? toCard(r) : null;
    },
    async replaceCards(deckId, input) {
      const existing = new Map(
        db
          .select()
          .from(t.cards)
          .where(eq(t.cards.deckId, deckId))
          .all()
          .map((c) => [c.id, c]),
      );
      db.transaction((tx) => {
        const keep = new Set<string>();
        input.forEach((c, position) => {
          const prev = c.id ? existing.get(c.id) : undefined;
          const row = {
            id: prev ? prev.id : randomUUID(),
            deckId,
            position,
            term: c.term,
            reading: c.reading ?? null,
            meaning: c.meaning,
            meaningAlt: c.meaningAlt ?? null,
            pos: c.pos ?? null,
            topic: c.topic ?? null,
            examples: c.examples ?? [],
            audioMediaId: c.audioMediaId ?? null,
            imageMediaId: c.imageMediaId ?? null,
            writingPrompt: c.writingPrompt ?? null,
            moderationStatus: prev?.moderationStatus ?? 'active',
          };
          keep.add(row.id);
          if (prev) tx.update(t.cards).set(row).where(eq(t.cards.id, row.id)).run();
          else tx.insert(t.cards).values(row).run();
        });
        const gone = [...existing.keys()].filter((id) => !keep.has(id));
        if (gone.length) tx.delete(t.cards).where(inArray(t.cards.id, gone)).run();
        tx.update(t.decks).set({ updatedAt: now() }).where(eq(t.decks.id, deckId)).run();
      });
      return this.listCards(deckId, { includeHidden: true });
    },
    async setCardStatus(id, status) {
      db.update(t.cards).set({ moderationStatus: status }).where(eq(t.cards.id, id)).run();
    },
    async countCards(deckId) {
      return (
        db
          .select({ n: count() })
          .from(t.cards)
          .where(and(eq(t.cards.deckId, deckId), ne(t.cards.moderationStatus, 'hidden')))
          .get()?.n ?? 0
      );
    },
  };
}

/* ---------------- Creators ---------------- */

export const toCreator = (r: typeof t.creators.$inferSelect): Creator => ({ ...r });

export function sqliteCreatorStore(db: Db): CreatorStore {
  return {
    async create(input) {
      const row = {
        id: randomUUID(),
        slug: input.slug,
        displayName: input.displayName,
        ownerUserId: input.ownerUserId,
        branding: input.branding ?? {},
        moderationStatus: 'active' as const,
        createdAt: now(),
      };
      db.insert(t.creators).values(row).run();
      return toCreator(row);
    },
    async getById(id) {
      const r = db.select().from(t.creators).where(eq(t.creators.id, id)).get();
      return r ? toCreator(r) : null;
    },
    async getBySlug(slug) {
      const r = db.select().from(t.creators).where(eq(t.creators.slug, slug)).get();
      return r ? toCreator(r) : null;
    },
    async getByOwner(userId) {
      const r = db.select().from(t.creators).where(eq(t.creators.ownerUserId, userId)).get();
      return r ? toCreator(r) : null;
    },
    async update(id, patch) {
      db.update(t.creators).set(patch).where(eq(t.creators.id, id)).run();
      return this.getById(id);
    },
  };
}

/* ---------------- Users and sessions ---------------- */

export function toUser(r: typeof t.users.$inferSelect): StoredUser {
  return {
    id: r.id,
    kind: r.kind,
    role: r.role,
    username: orUndef(r.username),
    displayName: r.displayName,
    email: orUndef(r.email),
    passwordHash: orUndef(r.passwordHash),
    googleSub: orUndef(r.googleSub),
    createdAt: r.createdAt,
  };
}

export function sqliteUserStore(db: Db): UserStore {
  return {
    async create(input) {
      const row = {
        id: randomUUID(),
        createdAt: now(),
        ...input,
        username: input.username ?? null,
        email: input.email ?? null,
        passwordHash: input.passwordHash ?? null,
        googleSub: input.googleSub ?? null,
      };
      db.insert(t.users).values(row).run();
      return toUser(row);
    },
    async getById(id) {
      const r = db.select().from(t.users).where(eq(t.users.id, id)).get();
      return r ? toUser(r) : null;
    },
    async getByUsername(username) {
      const r = db.select().from(t.users).where(eq(t.users.username, username)).get();
      return r ? toUser(r) : null;
    },
    async getByGoogleSub(sub) {
      const r = db.select().from(t.users).where(eq(t.users.googleSub, sub)).get();
      return r ? toUser(r) : null;
    },
    async update(id, patch) {
      db.update(t.users).set(patch).where(eq(t.users.id, id)).run();
      return this.getById(id);
    },
    async listByRole(role) {
      return db.select().from(t.users).where(eq(t.users.role, role)).orderBy(asc(t.users.createdAt)).all().map(toUser);
    },
    async createSession({ tokenHash, userId, expiresAt, device }) {
      db.insert(t.sessions)
        .values({ tokenHash, userId, expiresAt: expiresAt.getTime(), createdAt: now(), device: device ?? null })
        .run();
    },
    async getSession(tokenHash) {
      const r = db.select().from(t.sessions).where(eq(t.sessions.tokenHash, tokenHash)).get();
      return r ? { userId: r.userId, expiresAt: new Date(r.expiresAt) } : null;
    },
    async deleteSession(tokenHash) {
      db.delete(t.sessions).where(eq(t.sessions.tokenHash, tokenHash)).run();
    },
    async setSessionDevice(tokenHash, device) {
      db.update(t.sessions).set({ device }).where(eq(t.sessions.tokenHash, tokenHash)).run();
    },
    async listSessions(userId, at) {
      return db
        .select()
        .from(t.sessions)
        .where(and(eq(t.sessions.userId, userId), gt(t.sessions.expiresAt, at.getTime())))
        .orderBy(desc(t.sessions.createdAt))
        .all()
        .map((r) => ({ tokenHash: r.tokenHash, device: orUndef(r.device), createdAt: r.createdAt, expiresAt: new Date(r.expiresAt) }));
    },
    async deleteSessionsOf(userId, keep) {
      const where = keep ? and(eq(t.sessions.userId, userId), ne(t.sessions.tokenHash, keep)) : eq(t.sessions.userId, userId);
      return db.delete(t.sessions).where(where).run().changes;
    },
    async mergeUser(from, into) {
      if (from === into) return;
      db.transaction((tx) => {
        // Keep the account's own progress where both studied the same card.
        const theirs = new Set(
          tx
            .select()
            .from(t.progress)
            .where(eq(t.progress.userId, into))
            .all()
            .map((p) => `${p.cardId}|${p.skill}`),
        );
        for (const p of tx.select().from(t.progress).where(eq(t.progress.userId, from)).all()) {
          if (theirs.has(`${p.cardId}|${p.skill}`)) continue;
          tx.insert(t.progress)
            .values({ ...p, userId: into })
            .run();
        }
        tx.delete(t.progress).where(eq(t.progress.userId, from)).run();
        tx.update(t.attempts).set({ userId: into }).where(eq(t.attempts.userId, from)).run();
        for (const p of tx.select().from(t.pausedCards).where(eq(t.pausedCards.userId, from)).all()) {
          tx.insert(t.pausedCards)
            .values({ ...p, userId: into })
            .onConflictDoNothing()
            .run();
        }
        tx.delete(t.pausedCards).where(eq(t.pausedCards.userId, from)).run();
        tx.update(t.reports).set({ reporterId: into }).where(eq(t.reports.reporterId, from)).run();
        // The account keeps its own settings; a guest's settings move only if the account has none.
        if (!tx.select().from(t.learnerSettings).where(eq(t.learnerSettings.userId, into)).get()) {
          tx.update(t.learnerSettings).set({ userId: into }).where(eq(t.learnerSettings.userId, from)).run();
        }
        tx.delete(t.sessions).where(eq(t.sessions.userId, from)).run();
        tx.delete(t.users)
          .where(and(eq(t.users.id, from), eq(t.users.kind, 'guest')))
          .run();
      });
    },
  };
}

/* ---------------- Progress ---------------- */

/** True for a progress row whose word the learner paused. */
const pausedRow = sql`exists (select 1 from paused_cards pc where pc.user_id = ${t.progress.userId} and pc.card_id = ${t.progress.cardId})`;

export function sqliteProgressStore(db: Db): ProgressStore {
  return {
    async getForDeck(userId, deckId, skill) {
      const rows = db
        .select()
        .from(t.progress)
        .where(and(eq(t.progress.userId, userId), eq(t.progress.deckId, deckId), eq(t.progress.skill, skill)))
        .all();
      return new Map(rows.map((r) => [r.cardId, r.state]));
    },
    async get(userId, cardId, skill) {
      const r = db
        .select()
        .from(t.progress)
        .where(and(eq(t.progress.userId, userId), eq(t.progress.cardId, cardId), eq(t.progress.skill, skill)))
        .get();
      return r ? r.state : null;
    },
    async save(userId, deckId, cardId, skill, state) {
      const row = { userId, deckId, cardId, skill, state, due: state.due, updatedAt: state.last_review ?? now() };
      db.insert(t.progress)
        .values(row)
        .onConflictDoUpdate({ target: [t.progress.userId, t.progress.cardId, t.progress.skill], set: { state, due: state.due, updatedAt: row.updatedAt } })
        .run();
    },
    async logAttempt({ at, ...a }) {
      db.insert(t.attempts)
        .values({ ...a, ms: a.ms ?? null, clientId: a.clientId ?? null, createdAt: (at ?? new Date()).toISOString() })
        .run();
    },
    async applyAnswer({ at, ...a }, next) {
      const whereCard = and(eq(t.progress.userId, a.userId), eq(t.progress.cardId, a.cardId), eq(t.progress.skill, a.skill));
      // better-sqlite3 transactions are synchronous, so no other request can slip in between the read and the write.
      return db.transaction((tx) => {
        if (a.clientId) {
          const seen = tx
            .select({ id: t.attempts.id })
            .from(t.attempts)
            .where(and(eq(t.attempts.userId, a.userId), eq(t.attempts.clientId, a.clientId)))
            .get();
          if (seen) return { state: tx.select().from(t.progress).where(whereCard).get()?.state ?? null, duplicate: true };
        }
        const prev = tx.select().from(t.progress).where(whereCard).get();
        const state = next(prev?.state ?? null);
        const ts = (at ?? new Date()).toISOString();
        tx.insert(t.progress)
          .values({ userId: a.userId, deckId: a.deckId, cardId: a.cardId, skill: a.skill, state, due: state.due, updatedAt: state.last_review ?? ts })
          .onConflictDoUpdate({ target: [t.progress.userId, t.progress.cardId, t.progress.skill], set: { state, due: state.due, updatedAt: state.last_review ?? ts } })
          .run();
        tx.insert(t.attempts)
          .values({ userId: a.userId, deckId: a.deckId, cardId: a.cardId, skill: a.skill, outcome: a.outcome, grade: a.grade, ms: a.ms ?? null, clientId: a.clientId ?? null, createdAt: ts })
          .run();
        return { state, duplicate: false };
      });
    },
    async stats(userId, deckId) {
      const out = Object.fromEntries(SKILL_MODES.map((m) => [m, { studied: 0, answers: 0 }])) as Record<SkillMode, { studied: number; answers: number }>;
      const studied = db
        .select({ skill: t.progress.skill, n: count() })
        .from(t.progress)
        .where(and(eq(t.progress.userId, userId), eq(t.progress.deckId, deckId)))
        .groupBy(t.progress.skill)
        .all();
      for (const r of studied) out[r.skill].studied = r.n;
      const answers = db
        .select({ skill: t.attempts.skill, n: count() })
        .from(t.attempts)
        .where(and(eq(t.attempts.userId, userId), eq(t.attempts.deckId, deckId)))
        .groupBy(t.attempts.skill)
        .all();
      for (const r of answers) if (r.skill in out) out[r.skill as SkillMode].answers = r.n;
      return out;
    },

    async dueByDeck(userId, at, endOfToday) {
      return db
        .select({
          deckId: t.progress.deckId,
          skill: t.progress.skill,
          studied: count(),
          dueNow: sql<number>`sum(case when ${t.progress.due} <= ${at.toISOString()} and not ${pausedRow} then 1 else 0 end)`,
          dueToday: sql<number>`sum(case when ${t.progress.due} < ${endOfToday.toISOString()} and not ${pausedRow} then 1 else 0 end)`,
          lastStudiedAt: sql<string>`max(${t.progress.updatedAt})`,
        })
        .from(t.progress)
        .where(eq(t.progress.userId, userId))
        .groupBy(t.progress.deckId, t.progress.skill)
        .all();
    },

    async dueByDay(userId, until, dayShift) {
      const day = sql<string>`date(${t.progress.due}, ${shiftModifier(dayShift)})`;
      return db
        .select({ day, count: count() })
        .from(t.progress)
        .where(and(eq(t.progress.userId, userId), lt(t.progress.due, until.toISOString()), sql`not ${pausedRow}`))
        .groupBy(day)
        .all();
    },

    async answersByDay(userId, since, dayShift) {
      const day = sql<string>`date(${t.attempts.createdAt}, ${shiftModifier(dayShift)})`;
      return db
        .select({ day, answers: count(), right: sql<number>`sum(case when ${t.attempts.outcome} in ('right', 'near') then 1 else 0 end)` })
        .from(t.attempts)
        .where(and(eq(t.attempts.userId, userId), gte(t.attempts.createdAt, since.toISOString())))
        .groupBy(day)
        .orderBy(day)
        .all();
    },

    async bestStability(userId) {
      return db
        .select({ s: sql<number>`max(json_extract(${t.progress.state}, '$.stability'))` })
        .from(t.progress)
        .where(eq(t.progress.userId, userId))
        .groupBy(t.progress.cardId)
        .all()
        .map((r) => Number(r.s) || 0);
    },

    async trouble(userId, since, limit) {
      const misses = sql<number>`sum(case when ${t.attempts.outcome} in ('wrong', 'dontKnow') then 1 else 0 end)`;
      const lapses = sql<number>`coalesce((select max(json_extract(p.state, '$.lapses')) from progress p where p.user_id = ${t.attempts.userId} and p.card_id = ${t.attempts.cardId}), 0)`;
      return db
        .select({ cardId: t.attempts.cardId, deckId: t.attempts.deckId, answers: count(), misses, lapses })
        .from(t.attempts)
        .where(
          and(
            eq(t.attempts.userId, userId),
            gte(t.attempts.createdAt, since.toISOString()),
            sql`not exists (select 1 from paused_cards pc where pc.user_id = ${t.attempts.userId} and pc.card_id = ${t.attempts.cardId})`,
          ),
        )
        .groupBy(t.attempts.cardId, t.attempts.deckId)
        .having(sql`${misses} >= 2`)
        .orderBy(sql`${misses} desc`, sql`count(*) asc`)
        .limit(limit)
        .all();
    },

    async pause(userId, deckId, cardId, reason, at = new Date()) {
      db.insert(t.pausedCards).values({ userId, deckId, cardId, reason, pausedAt: at.toISOString() }).onConflictDoNothing().run();
    },
    async resume(userId, cardId) {
      return (
        db
          .delete(t.pausedCards)
          .where(and(eq(t.pausedCards.userId, userId), eq(t.pausedCards.cardId, cardId)))
          .run().changes > 0
      );
    },
    async pausedInDeck(userId, deckId) {
      return db
        .select({ cardId: t.pausedCards.cardId })
        .from(t.pausedCards)
        .where(and(eq(t.pausedCards.userId, userId), eq(t.pausedCards.deckId, deckId)))
        .all()
        .map((r) => r.cardId);
    },
    async pausedList(userId) {
      return db
        .select()
        .from(t.pausedCards)
        .where(eq(t.pausedCards.userId, userId))
        .orderBy(desc(t.pausedCards.pausedAt))
        .all()
        .map(({ userId: _u, ...r }) => r);
    },
  };
}

/** SQLite date modifier for a shift in minutes, e.g. 90 -> "+90 minutes". */
const shiftModifier = (minutes: number) => `${minutes >= 0 ? '+' : ''}${Math.trunc(minutes)} minutes`;

/* ---------------- Learner settings ---------------- */

export const DEFAULT_SETTINGS: LearnerSettings = { dailyGoal: 20 };

export function sqliteSettingsStore(db: Db): SettingsStore {
  return {
    async get(userId) {
      const r = db.select().from(t.learnerSettings).where(eq(t.learnerSettings.userId, userId)).get();
      return r ? { dailyGoal: r.dailyGoal } : { ...DEFAULT_SETTINGS };
    },
    async update(userId, patch) {
      const next = { ...(await this.get(userId)), ...patch };
      db.insert(t.learnerSettings)
        .values({ userId, ...next, updatedAt: now() })
        .onConflictDoUpdate({ target: t.learnerSettings.userId, set: { ...next, updatedAt: now() } })
        .run();
      return next;
    },
  };
}

/* ---------------- Reports ---------------- */

const toReport = (r: typeof t.reports.$inferSelect): Report => ({ ...r, note: orUndef(r.note), reporterId: orUndef(r.reporterId) });

export function sqliteReportStore(db: Db): ReportStore {
  return {
    async create(input) {
      const row = { id: randomUUID(), status: 'open' as const, createdAt: now(), ...input, note: input.note ?? null, reporterId: input.reporterId ?? null };
      db.insert(t.reports).values(row).run();
      return toReport(row);
    },
    async countOpen(targetType, targetId) {
      return (
        db
          // Distinct reporters, so one person reporting twice counts once.
          .select({ n: sql<number>`count(distinct coalesce(${t.reports.reporterId}, ${t.reports.id}))` })
          .from(t.reports)
          .where(and(eq(t.reports.targetType, targetType), eq(t.reports.targetId, targetId), eq(t.reports.status, 'open')))
          .get()?.n ?? 0
      );
    },
    async listOpen() {
      return db.select().from(t.reports).where(eq(t.reports.status, 'open')).orderBy(asc(t.reports.createdAt)).all().map(toReport);
    },
    async resolveForTarget(targetType, targetId) {
      db.update(t.reports)
        .set({ status: 'resolved' })
        .where(and(eq(t.reports.targetType, targetType), eq(t.reports.targetId, targetId)))
        .run();
    },
  };
}

/* ---------------- Rate limiting ---------------- */

/** Sliding-window limiter kept in SQLite, so limits survive a restart. */
export function sqliteRateLimiter(db: Db, clock: () => number = Date.now): RateLimiter {
  return {
    async hit(key, limit, windowMs) {
      const at = clock();
      const since = at - windowMs;
      return db.transaction((tx) => {
        tx.delete(t.rateEvents)
          .where(and(eq(t.rateEvents.key, key), lt(t.rateEvents.at, since)))
          .run();
        const recent = tx
          .select({ at: t.rateEvents.at })
          .from(t.rateEvents)
          .where(and(eq(t.rateEvents.key, key), gte(t.rateEvents.at, since)))
          .orderBy(asc(t.rateEvents.at))
          .all();
        if (recent.length >= limit) return { ok: false, retryAfterMs: Math.max(0, recent[0].at + windowMs - at) };
        tx.insert(t.rateEvents).values({ key, at }).run();
        return { ok: true, retryAfterMs: 0 };
      });
    },
  };
}

/* ---------------- Maintenance ---------------- */

export function sqliteMaintenance(db: Db, sqlite: Sqlite): MaintenanceStore {
  return {
    async ping() {
      sqlite.prepare('select 1').get();
    },
    async stats(now) {
      const one = (query: string, ...params: unknown[]) =>
        Number(
          (sqlite
            .prepare(query)
            .pluck()
            .get(...params) as number | null) ?? 0,
        );
      const kinds = sqlite.prepare('select kind, count(*) as n from users group by kind').all() as { kind: string; n: number }[];
      return {
        guests: kinds.find((k) => k.kind === 'guest')?.n ?? 0,
        members: kinds.find((k) => k.kind === 'member')?.n ?? 0,
        sessions: one('select count(*) from sessions where expires_at > ?', now.getTime()),
        decks: one('select count(*) from decks'),
        cards: one('select count(*) from cards'),
        openReports: one("select count(*) from reports where status = 'open'"),
        databaseBytes: one('select page_count * page_size from pragma_page_count(), pragma_page_size()'),
        mediaBytes: one('select coalesce(sum(size), 0) from media'),
      };
    },
    async pruneExpiredSessions(at) {
      return db.delete(t.sessions).where(lt(t.sessions.expiresAt, at.getTime())).run().changes;
    },
    async pruneRateEvents(before) {
      return db.delete(t.rateEvents).where(lt(t.rateEvents.at, before.getTime())).run().changes;
    },
    async pruneResetLinks(before) {
      return sqliteResetLinkStore(db).prune(before);
    },
    async checkpoint() {
      sqlite.pragma('wal_checkpoint(TRUNCATE)');
    },
    async backup(destFile) {
      await mkdir(dirname(destFile), { recursive: true });
      // SQLite's online backup API: a consistent snapshot even while writes go on.
      await sqlite.backup(destFile);
      // A rollback-journal file stands alone (no -wal/-shm needed), so it can be
      // opened from anywhere, even a read-only folder. The app turns WAL back on.
      const copy = new Database(destFile);
      copy.pragma('journal_mode = DELETE');
      copy.close();
      return { bytes: statSync(destFile).size };
    },
    async orphanMedia(before) {
      const rows = sqlite
        .prepare(
          `select m.id from media m
           where m.created_at < ?
             and not exists (select 1 from cards c where c.audio_media_id = m.id or c.image_media_id = m.id)
             and not exists (select 1 from decks d where instr(d.branding, m.id) > 0)
             and not exists (select 1 from creators cr where instr(cr.branding, m.id) > 0)`,
        )
        .all(before.toISOString()) as { id: string }[];
      return rows.map((r) => r.id);
    },
  };
}
