/** Small typed client for the local API. */
import type { Branding, Card, Creator, Deck, DeckRules, ModerationStatus, PracticeDeck, Report, ReportReason, SkillMode, User } from '../core/types';
import type { SrsState } from '../core/srs';
import type { AnkiImport } from '../core/importers/table';
import type { ExportFormat } from '../core/importers/export';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function call<T>(method: string, url: string, body?: unknown, contentType = 'application/octet-stream'): Promise<T> {
  const init: RequestInit = { method, credentials: 'same-origin', headers: {} };
  if (body instanceof FormData) init.body = body;
  else if (body instanceof Uint8Array) {
    init.body = body as Uint8Array<ArrayBuffer>;
    (init.headers as Record<string, string>)['Content-Type'] = contentType;
  } else if (body !== undefined) {
    init.body = JSON.stringify(body);
    (init.headers as Record<string, string>)['Content-Type'] = 'application/json';
  }
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError((data as { error?: string }).error ?? `Request failed (${res.status})`, res.status);
  return data as T;
}

export type StudioDeck = Deck & { cardCount: number };
/** A browser signed in to this account. */
export interface DeviceSession {
  id: string;
  device: string;
  createdAt: string;
  expiresAt: string;
  current: boolean;
}
import type { PausedWord } from '../core/dashboard';
export type { PausedWord };
export type CreatorPageData = {
  creator: { slug: string; displayName: string; branding: Branding };
  decks: { code: string; title: string; description: string; targetLang: string; sourceLang: string; moderationStatus: ModerationStatus; cardCount: number }[];
};
export type QueueItem = Report & { targetTitle: string; deckCode?: string; targetStatus: ModerationStatus };

import type { Dashboard as DashboardData } from '../core/dashboard';
export type { DashboardData };
export type { DashboardDeck } from '../core/dashboard';

/** The browser's offset from UTC in minutes (India: -330), so days end at the learner's own 4 a.m. */
export const tzOffset = () => new Date().getTimezoneOffset();

/** A one-time link an admin hands to someone who forgot their password. */
export interface ResetLink {
  username: string;
  displayName: string;
  /** /reset-password#secret */
  path: string;
  /** Full address, when the server knows its public address. */
  url?: string;
  expiresAt: string;
}

export const api = {
  dashboard: () => call<DashboardData>('GET', `/api/me/dashboard?tz=${tzOffset()}`),
  updateSettings: (b: { dailyGoal?: number }) => call<{ settings: { dailyGoal: number } }>('PATCH', '/api/me/settings', b),

  config: () => call<{ baseDomain: string; google: 'mock' | 'google'; tenant: string | null }>('GET', '/api/config'),
  me: () => call<{ user: User | null; creator: Creator | null }>('GET', '/api/me'),
  guest: () => call<{ user: User }>('POST', '/api/auth/guest'),
  register: (b: { username: string; password: string; displayName?: string }) => call<{ user: User }>('POST', '/api/auth/register', b),
  login: (b: { username: string; password: string }) => call<{ user: User }>('POST', '/api/auth/login', b),
  logout: () => call<{ ok: true }>('POST', '/api/auth/logout'),
  /** A plain link downloads it: the browser sends the session cookie and saves the attachment. */
  myDataUrl: '/api/me/export',
  deleteAccount: (b: { confirm: string; password?: string }) => call<{ ok: true; files: number }>('DELETE', '/api/me', b),
  rename: (displayName: string) => call<{ user: User }>('PATCH', '/api/me', { displayName }),
  changePassword: (b: { currentPassword: string; newPassword: string }) => call<{ user: User; ended: number }>('POST', '/api/me/password', b),
  sessions: () => call<{ sessions: DeviceSession[] }>('GET', '/api/me/sessions'),
  endSession: (id: string) => call<{ ok: true }>('DELETE', `/api/me/sessions/${encodeURIComponent(id)}`),
  endOtherSessions: () => call<{ ended: number }>('DELETE', '/api/me/sessions'),
  /** Forgotten password: whose reset link this is, then set the new password with it. */
  checkResetLink: (token: string) => call<{ username: string; displayName: string; expiresAt: string }>('POST', '/api/auth/reset/check', { token }),
  resetPassword: (b: { token: string; password: string }) => call<{ username: string; sessionsEnded: number }>('POST', '/api/auth/reset', b),

  deckByCode: (code: string) => call<PracticeDeck>('GET', `/api/decks/code/${encodeURIComponent(code)}`),
  creatorPage: (slug: string) => call<CreatorPageData>('GET', `/api/creators/${encodeURIComponent(slug)}`),
  progress: (deckId: string, skill: SkillMode) =>
    call<{ progress: Record<string, SrsState>; stats: Record<SkillMode, { studied: number; answers: number }>; paused: string[] }>('GET', `/api/progress/${deckId}?skill=${skill}`),
  /** Take a word out of practice (all skills) until it is resumed. */
  pauseWord: (b: { deckId: string; cardId: string; reason?: 'leech' | 'manual' }) => call<{ ok: true }>('POST', '/api/me/paused', b),
  resumeWord: (cardId: string) => call<{ ok: true; resumed: boolean }>('DELETE', `/api/me/paused/${cardId}`),
  pausedWords: () => call<{ words: PausedWord[] }>('GET', '/api/me/paused'),
  answer: (b: { deckId: string; cardId: string; skill: SkillMode; grade: number; outcome: string; ms?: number }) => call<{ state: SrsState }>('POST', '/api/progress', b),
  report: (b: { targetType: 'deck' | 'card'; targetId: string; reason: ReportReason; note?: string }) => call<{ ok: true; status: ModerationStatus }>('POST', '/api/reports', b),

  myDecks: () => call<{ creator: Creator; decks: StudioDeck[] }>('GET', '/api/studio/decks'),
  createDeck: (b: unknown) => call<{ deck: Deck }>('POST', '/api/studio/decks', b),
  studioDeck: (id: string) => call<{ deck: Deck; rules: DeckRules; creator: Creator; cards: Card[] }>('GET', `/api/studio/decks/${id}`),
  updateDeck: (id: string, b: unknown) => call<{ deck: Deck }>('PATCH', `/api/studio/decks/${id}`, b),
  deleteDeck: (id: string) => call<{ ok: true }>('DELETE', `/api/studio/decks/${id}`),
  /** Preview an Anki collection (or whole package); nothing is saved. */
  importAnki: (bytes: Uint8Array, hadMedia: boolean) => call<AnkiImport>('POST', `/api/studio/import/anki${hadMedia ? '?media=1' : ''}`, bytes),
  importMedia: (zip: Uint8Array) =>
    call<{ stored: Record<string, string>; skipped: { name: string; reason: string }[]; usage: { bytes: number; quotaBytes: number } }>('POST', '/api/studio/import/media', zip, 'application/zip'),
  exportUrl: (id: string, format: ExportFormat) => `/api/studio/decks/${id}/export?format=${format}`,
  saveCards: (id: string, text: string) => call<{ cards: Card[] }>('PUT', `/api/studio/decks/${id}/cards`, { text }),
  setCardMedia: (id: string, cardId: string, kind: 'audio' | 'image', mediaId: string | null) => call<{ cards: Card[] }>('PUT', `/api/studio/decks/${id}/cards/${cardId}/${kind}`, { mediaId }),
  updateCreator: (b: { displayName?: string; branding?: Branding }) => call<{ creator: Creator }>('PATCH', '/api/studio/creator', b),
  upload: (file: Blob) => {
    const fd = new FormData();
    fd.append('file', file);
    return call<{ id: string; url: string; mime: string; size: number }>('POST', '/api/media', fd);
  },

  reports: () => call<{ reports: QueueItem[] }>('GET', '/api/admin/reports'),
  setStatus: (b: { targetType: 'deck' | 'card'; targetId: string; status: ModerationStatus }) => call<{ ok: true }>('POST', '/api/admin/status', b),
  makeResetLink: (username: string) => call<ResetLink>('POST', '/api/admin/reset-links', { username }),
};

export const mediaUrl = (id?: string) => (id ? `/media/${id}` : undefined);

export const LANGUAGES: Record<string, string> = {
  ar: 'Arabic',
  bn: 'Bengali',
  de: 'German',
  en: 'English',
  es: 'Spanish',
  fr: 'French',
  hi: 'Hindi',
  id: 'Indonesian',
  it: 'Italian',
  ja: 'Japanese',
  ko: 'Korean',
  mr: 'Marathi',
  ne: 'Nepali',
  pt: 'Portuguese',
  ru: 'Russian',
  ta: 'Tamil',
  th: 'Thai',
  tr: 'Turkish',
  uk: 'Ukrainian',
  ur: 'Urdu',
  vi: 'Vietnamese',
  zh: 'Chinese',
};
export const langName = (code?: string) => (code ? (LANGUAGES[code.split('-')[0]] ?? code) : '');
