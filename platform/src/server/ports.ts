/**
 * Ports: the interfaces between the app and the outside world.
 *
 * Services and HTTP routes only talk to these. Today each one has a local
 * adapter (SQLite file, local folder, mock Google). To go to production, add
 * a cloud adapter that implements the same interface (Postgres/Supabase,
 * S3/R2, real Google OAuth) and switch it in container.ts. Nothing in core/,
 * services/ or http/ needs to change.
 */
import type { Branding, Card, Creator, Deck, ModerationStatus, Report, ReportTarget, SkillMode, User, UserRole, Visibility } from '../core/types';
import type { SrsState } from '../core/srs';

/* ---------------- Data stores ---------------- */

export type NewDeck = Omit<Deck, 'id' | 'createdAt' | 'updatedAt' | 'moderationStatus'> & { moderationStatus?: ModerationStatus };
export type DeckPatch = Partial<Pick<Deck, 'title' | 'description' | 'targetLang' | 'sourceLang' | 'altLang' | 'scriptMeta' | 'ruleOverrides' | 'branding' | 'visibility' | 'moderationStatus'>>;
export type NewCard = Omit<Card, 'id' | 'deckId' | 'position' | 'moderationStatus'> & { id?: string };

export class DuplicateCodeError extends Error {
  constructor(code: string) {
    super(`Deck code ${code} is already taken.`);
    this.name = 'DuplicateCodeError';
  }
}

export interface DeckStore {
  /** Throws DuplicateCodeError if the code is taken (the store's unique index is the final guard). */
  create(deck: NewDeck): Promise<Deck>;
  getById(id: string): Promise<Deck | null>;
  getByCode(code: string): Promise<Deck | null>;
  codeExists(code: string): Promise<boolean>;
  listByCreator(creatorId: string, opts?: { visibility?: Visibility; includeHidden?: boolean }): Promise<Deck[]>;
  update(id: string, patch: DeckPatch): Promise<Deck | null>;
  delete(id: string): Promise<void>;
  listCards(deckId: string, opts?: { includeHidden?: boolean }): Promise<Card[]>;
  getCard(id: string): Promise<Card | null>;
  /** Replace all cards of a deck, in the given order. Keeps ids that are passed in, so progress survives edits. */
  replaceCards(deckId: string, cards: NewCard[]): Promise<Card[]>;
  setCardStatus(id: string, status: ModerationStatus): Promise<void>;
  countCards(deckId: string): Promise<number>;
}

export interface CreatorStore {
  create(input: { slug: string; displayName: string; ownerUserId: string; branding?: Branding }): Promise<Creator>;
  getById(id: string): Promise<Creator | null>;
  getBySlug(slug: string): Promise<Creator | null>;
  getByOwner(userId: string): Promise<Creator | null>;
  update(id: string, patch: Partial<Pick<Creator, 'displayName' | 'branding' | 'moderationStatus'>>): Promise<Creator | null>;
}

export interface StoredUser extends User {
  passwordHash?: string;
  googleSub?: string;
}

export interface StoredSession {
  tokenHash: string;
  device?: string;
  createdAt: string;
  expiresAt: Date;
}

export interface UserStore {
  create(input: Omit<StoredUser, 'id' | 'createdAt'>): Promise<StoredUser>;
  getById(id: string): Promise<StoredUser | null>;
  getByUsername(username: string): Promise<StoredUser | null>;
  getByGoogleSub(sub: string): Promise<StoredUser | null>;
  update(id: string, patch: Partial<Omit<StoredUser, 'id' | 'createdAt'>>): Promise<StoredUser | null>;
  /** Accounts with this role, oldest first. */
  listByRole(role: UserRole): Promise<StoredUser[]>;
  createSession(input: { tokenHash: string; userId: string; expiresAt: Date; device?: string }): Promise<void>;
  getSession(tokenHash: string): Promise<{ userId: string; expiresAt: Date } | null>;
  deleteSession(tokenHash: string): Promise<void>;
  /** Name the device behind a session ("Chrome on Android"). */
  setSessionDevice(tokenHash: string, device: string): Promise<void>;
  /** An account's sessions that have not expired by `now`, newest first. */
  listSessions(userId: string, now: Date): Promise<StoredSession[]>;
  /** Delete an account's sessions, except the one with token hash `keep`. Returns how many. */
  deleteSessionsOf(userId: string, keep?: string): Promise<number>;
  /** Move everything a guest did to another user (when a guest signs in to an existing account). */
  mergeUser(fromUserId: string, intoUserId: string): Promise<void>;
}

/** A one-time link to set a new password. Only the hash of its secret is stored. */
export interface StoredResetLink {
  tokenHash: string;
  userId: string;
  /** The admin account that made it, or "command-line". */
  createdBy: string;
  createdAt: string;
  expiresAt: Date;
  usedAt: string | null;
}

export interface ResetLinkStore {
  /** Store a new link. The account's older unused links stop working. */
  create(link: Omit<StoredResetLink, 'createdAt' | 'usedAt'>): Promise<void>;
  get(tokenHash: string): Promise<StoredResetLink | null>;
  /**
   * In one transaction: mark the link used (only while it is unused and has not
   * expired at `now`), set the account's password hash, and end every session
   * of the account. Null when the link cannot be used.
   */
  redeem(tokenHash: string, passwordHash: string, now: Date): Promise<{ userId: string; sessionsEnded: number } | null>;
  /** An account's links, newest first. */
  listOf(userId: string): Promise<StoredResetLink[]>;
  /** Delete links that expired or were used before `before`. Returns how many. */
  prune(before: Date): Promise<number>;
}

export interface Attempt {
  userId: string;
  deckId: string;
  cardId: string;
  skill: SkillMode;
  outcome: string;
  grade: number;
  ms?: number;
  /** When the answer was given. Default: now. */
  at?: Date;
  /** Idempotency key from the browser's outbox. */
  clientId?: string;
}

/** Studied cards of one deck and skill, and how many are due. */
export interface DeckDueRow {
  deckId: string;
  skill: SkillMode;
  studied: number;
  dueNow: number;
  dueToday: number;
  lastStudiedAt: string;
}

export interface TroubleRow {
  cardId: string;
  deckId: string;
  answers: number;
  misses: number;
  lapses: number;
}

export interface ProgressStore {
  /** Memory state of every studied card in a deck, for one learner and skill. */
  getForDeck(userId: string, deckId: string, skill: SkillMode): Promise<Map<string, SrsState>>;
  get(userId: string, cardId: string, skill: SkillMode): Promise<SrsState | null>;
  save(userId: string, deckId: string, cardId: string, skill: SkillMode, state: SrsState): Promise<void>;
  logAttempt(a: Attempt): Promise<void>;
  /**
   * Store one answer and the card's new memory state in one transaction.
   * `next` receives the current state (null for a card never studied) and
   * returns the new one. If this learner already sent `clientId`, nothing
   * changes and `duplicate` is true (the outbox may send an answer twice).
   */
  applyAnswer(a: Attempt, next: (prev: SrsState | null) => SrsState): Promise<{ state: SrsState | null; duplicate: boolean }>;
  /** Studied cards and answers per skill, for a learner in a deck. */
  stats(userId: string, deckId: string): Promise<Record<SkillMode, { studied: number; answers: number }>>;

  /* Dashboard queries. `dayShift` is minutes added to UTC so that the UTC date is the learner's study day. */

  /** Per deck and skill: studied cards, due now, due before `endOfToday`. */
  dueByDeck(userId: string, now: Date, endOfToday: Date): Promise<DeckDueRow[]>;
  /** Cards due per study day before `until` (overdue days included). */
  dueByDay(userId: string, until: Date, dayShift: number): Promise<{ day: string; count: number }[]>;
  /** Answers per study day since `since`. */
  answersByDay(userId: string, since: Date, dayShift: number): Promise<{ day: string; answers: number; right: number }[]>;
  /** Highest stability (days) per studied card, across skills. */
  bestStability(userId: string): Promise<number[]>;
  /** Cards with the most misses since `since`, with their lapse counts. Paused cards are left out. */
  trouble(userId: string, since: Date, limit: number): Promise<TroubleRow[]>;

  /* Paused words: out of sessions and due counts until resumed. */

  pause(userId: string, deckId: string, cardId: string, reason: PauseReason, at?: Date): Promise<void>;
  resume(userId: string, cardId: string): Promise<boolean>;
  pausedInDeck(userId: string, deckId: string): Promise<string[]>;
  pausedList(userId: string): Promise<PausedRow[]>;
}

export type PauseReason = 'leech' | 'manual';
export interface PausedRow {
  cardId: string;
  deckId: string;
  reason: PauseReason;
  pausedAt: string;
}

export type { LearnerSettings } from '../core/dashboard';
import type { LearnerSettings } from '../core/dashboard';

export interface SettingsStore {
  get(userId: string): Promise<LearnerSettings>;
  update(userId: string, patch: Partial<LearnerSettings>): Promise<LearnerSettings>;
}

export interface ReportStore {
  create(input: Omit<Report, 'id' | 'createdAt' | 'status'>): Promise<Report>;
  countOpen(targetType: ReportTarget, targetId: string): Promise<number>;
  listOpen(): Promise<Report[]>;
  resolveForTarget(targetType: ReportTarget, targetId: string): Promise<void>;
}

/* ---------------- Accounts: a learner's own data ---------------- */

/** One answer as the learner gave it. */
export interface ExportedAnswer {
  deckId: string;
  cardId: string;
  skill: string;
  outcome: string;
  grade: number;
  ms?: number;
  at: string;
}

/**
 * Everything stored about one account, in one JSON file. Secrets stay out:
 * no password hash, no session tokens, no file paths on the server.
 */
export interface AccountExport {
  format: 'vocab-platform-account';
  version: 1;
  exportedAt: string;
  account: User & { signsInWith: Array<'password' | 'google'> };
  settings: LearnerSettings | null;
  creator: Creator | null;
  decks: Array<Deck & { cards: Card[] }>;
  progress: Array<{ deckId: string; cardId: string; skill: SkillMode; state: SrsState; due: string; updatedAt: string }>;
  answers: ExportedAnswer[];
  paused: PausedRow[];
  reports: Array<Pick<Report, 'targetType' | 'targetId' | 'deckId' | 'reason' | 'note' | 'status' | 'createdAt'>>;
  media: Array<{ id: string; mime: string; size: number; url: string; createdAt: string }>;
  /** Signed-in browsers: the device label and dates only. */
  sessions: Array<{ device?: string; createdAt: string; expiresAt: string }>;
  /** Password reset links made for this account (never the links themselves). */
  passwordResets: Array<{ createdAt: string; expiresAt: string; usedAt?: string }>;
}

export interface AccountStore {
  /** Everything stored about the account, or null if there is no such account. */
  exportData(userId: string): Promise<AccountExport | null>;
  /**
   * Delete the account and everything it owns, in one transaction: its creator
   * page, decks and words (other learners' progress on them too, though their
   * answer history stays theirs), its progress, answers, paused words, settings
   * and sessions. Reports it filed stay for moderators, without its id. Returns
   * its uploads that nothing uses any more, for the caller to remove (files
   * live outside the database).
   */
  deleteAccount(userId: string): Promise<{ deleted: boolean; mediaIds: string[] }>;
}

/* ---------------- Infrastructure ---------------- */

/** Upkeep of the database itself: health check, pruning, backups. */
/** Counts and sizes for the metrics endpoint. */
export interface SiteStats {
  guests: number;
  members: number;
  /** Sessions that have not expired. */
  sessions: number;
  decks: number;
  cards: number;
  openReports: number;
  databaseBytes: number;
  mediaBytes: number;
}

export interface MaintenanceStore {
  /** Counts and sizes, for monitoring. */
  stats(now: Date): Promise<SiteStats>;
  /** A cheap query that proves the database answers. Throws if it does not. */
  ping(): Promise<void>;
  /** Delete sessions that expired before `now`. Returns how many. */
  pruneExpiredSessions(now: Date): Promise<number>;
  /** Delete rate-limit rows older than `before`. Returns how many. */
  pruneRateEvents(before: Date): Promise<number>;
  /** Delete password reset links that expired or were used before `before`. Returns how many. */
  pruneResetLinks(before: Date): Promise<number>;
  /** Fold the write-ahead log back into the main file (keeps the WAL small). */
  checkpoint(): Promise<void>;
  /** Write a consistent copy of the database to `destFile` while the app keeps running. */
  backup(destFile: string): Promise<{ bytes: number }>;
  /** Uploads older than `before` that no card, deck or creator page uses (left by a cancelled import, say). */
  orphanMedia(before: Date): Promise<string[]>;
}

export interface StoredMedia {
  id: string;
  mime: string;
  size: number;
  /** Public URL path, e.g. /media/abc.png. */
  url: string;
}

/** A file the media store refuses (wrong type, too big); the message is shown to the user. */
export class MediaRejectedError extends Error {}

export interface MediaStore {
  put(input: { bytes: Uint8Array; mime: string; ownerId: string }): Promise<StoredMedia>;
  get(id: string): Promise<{ bytes: Uint8Array; mime: string } | null>;
  /** Who uploaded these files and what they are; unknown ids are left out. */
  info(ids: readonly string[]): Promise<Map<string, { ownerId: string; mime: string; size: number }>>;
  /** Bytes and files an account has stored, for the media quota. */
  usage(ownerId: string): Promise<{ bytes: number; files: number }>;
  remove(id: string): Promise<void>;
}

export interface RateLimiter {
  /** Count one action for `key`; ok is false once `limit` actions happened within `windowMs`. */
  hit(key: string, limit: number, windowMs: number): Promise<{ ok: boolean; retryAfterMs: number }>;
}

export interface GoogleProfile {
  sub: string;
  email?: string;
  name?: string;
}

/**
 * Google sign-in. The local mock shows a "pretend Google" page; the real
 * provider would redirect to accounts.google.com and verify the id token.
 */
export interface GoogleProvider {
  readonly kind: 'mock' | 'google';
  /** Where to send the browser to start signing in. */
  authorizeUrl(state: string): string;
  /** Turn the callback's query (code, or the mock's form fields) into a profile. */
  exchange(params: Record<string, string>): Promise<GoogleProfile>;
}

/* ---------------- Services exposed to HTTP ---------------- */

export interface SessionInfo {
  user: User;
  token: string;
  expiresAt: Date;
}

/** A signed-in browser, as the account owner sees it. */
export interface DeviceSession {
  /** Stable for the session, but not its token or the token's hash. */
  id: string;
  device: string;
  createdAt: string;
  expiresAt: string;
  /** The browser asking. */
  current: boolean;
}

export interface AuthService {
  /** Start practicing without an account. */
  startGuest(): Promise<SessionInfo>;
  /**
   * Create an account. If `currentUserId` is a guest, the guest becomes this account and keeps its progress.
   * The password must pass the rules in services/passwords.ts unless `checkPassword` is false (sample data only).
   */
  register(input: { username: string; password: string; displayName?: string }, currentUserId?: string, opts?: { checkPassword?: boolean }): Promise<SessionInfo>;
  login(input: { username: string; password: string }, currentUserId?: string): Promise<SessionInfo>;
  /** Finish Google sign-in with a verified profile. */
  signInWithGoogle(profile: GoogleProfile, currentUserId?: string): Promise<SessionInfo>;
  /** The user behind a session token, or null if it is unknown or expired. */
  getUser(token: string): Promise<User | null>;
  logout(token: string): Promise<void>;
  /** Remember which device a new session belongs to. */
  labelSession(token: string, device: string): Promise<void>;
  /** The account's signed-in browsers, the asking one first. */
  sessions(user: User, token: string): Promise<DeviceSession[]>;
  /** Sign one other browser out. False if the account has no such session. */
  endSession(user: User, token: string, sessionId: string): Promise<boolean>;
  /** Sign every other browser out. Returns how many. */
  endOtherSessions(user: User, token: string): Promise<number>;
  /**
   * Change the password (the current one is required). Every session ends,
   * this browser's too, and a new one is issued for it, so a stolen session
   * stops working. Returns that new session and how many others ended.
   */
  changePassword(user: User, input: { currentPassword: string; newPassword: string }): Promise<{ session: SessionInfo; ended: number }>;
  /** Change the name shown for a member. */
  rename(user: User, displayName: string): Promise<User>;
}

export interface ModerationService {
  /** Report a deck or card. Enough open reports flag it automatically. */
  report(input: {
    targetType: ReportTarget;
    targetId: string;
    reason: Report['reason'];
    note?: string;
    reporterId?: string;
    reporterKey: string;
  }): Promise<{ report: Report; status: ModerationStatus }>;
  setStatus(targetType: ReportTarget, targetId: string, status: ModerationStatus): Promise<void>;
  queue(): Promise<Array<Report & { targetTitle: string; deckCode?: string; targetStatus: ModerationStatus }>>;
}
