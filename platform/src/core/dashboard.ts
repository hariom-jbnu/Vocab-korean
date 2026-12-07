/** The "My learning" view, shared by the server (which builds it) and the website (which shows it). */
import type { MemoryStage, StreakInfo } from './stats';
import type { SkillMode } from './types';

export interface LearnerSettings {
  dailyGoal: number;
}

export interface DashboardDeck {
  deckId: string;
  code: string;
  title: string;
  targetLang: string;
  studied: number;
  dueNow: number;
  dueToday: number;
  lastStudiedAt: string;
  bySkill: Partial<Record<SkillMode, { studied: number; dueNow: number }>>;
  /** The skill with the most reviews due now (where "Review" should go). */
  nextSkill: SkillMode;
}

export interface Dashboard {
  today: string;
  totals: { words: number; dueNow: number; dueToday: number; answersToday: number };
  goal: LearnerSettings & { doneToday: number };
  streak: StreakInfo;
  decks: DashboardDeck[];
  forecast: { day: string; count: number }[];
  activity: { day: string; answers: number; right: number }[];
  stages: Record<MemoryStage, number>;
  trouble: { cardId: string; deckId: string; deckCode: string; term: string; meaning: string; answers: number; misses: number; lapses: number; leech: boolean }[];
}

/** A word the learner paused, with what they need to recognise it. */
export interface PausedWord {
  cardId: string;
  deckId: string;
  reason: 'leech' | 'manual';
  pausedAt: string;
  term: string;
  meaning: string;
  deckTitle: string;
  deckCode: string;
}
