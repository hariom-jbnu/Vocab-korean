/**
 * "My learning": everything a learner needs to decide what to do today,
 * across every deck they studied. Works for guests too.
 */
import { resolveRules } from '../../core/rules';
import { z } from 'zod';
import { bucketForecast, computeStreak, dayShiftMinutes, endOfStudyDay, isTrouble, MEMORY_STAGES, stageOf, studyDayKey, type MemoryStage } from '../../core/stats';
import { SKILL_MODES, type User } from '../../core/types';
import type { Dashboard, DashboardDeck } from '../../core/dashboard';

export type { Dashboard, DashboardDeck };
import type { DeckStore, LearnerSettings, ProgressStore, SettingsStore } from '../ports';
import { parseOrThrow } from './decks';

export const FORECAST_DAYS = 14;
export const ACTIVITY_DAYS = 182;
export const TROUBLE_DAYS = 60;
/** Answers on a day for it to count toward the streak (or the daily goal, if smaller). */
export const STREAK_MIN_ANSWERS = 5;

export const emptyDashboard = (today: string, settings: LearnerSettings): Dashboard => ({
  today,
  totals: { words: 0, dueNow: 0, dueToday: 0, answersToday: 0 },
  goal: { ...settings, doneToday: 0 },
  streak: { current: 0, best: 0, todayCounts: false, frozen: [] },
  decks: [],
  forecast: bucketForecast([], today, FORECAST_DAYS),
  activity: [],
  stages: { learning: 0, young: 0, mature: 0, mastered: 0 },
  trouble: [],
});

export const settingsSchema = z
  .object({ dailyGoal: z.number().int().min(5).max(1000) })
  .partial()
  .strict();

export function createDashboardService(deps: { decks: DeckStore; progress: ProgressStore; settings: SettingsStore; clock?: () => Date }) {
  const { decks, progress, settings, clock = () => new Date() } = deps;

  return {
    async get(user: User, tzOffset: number): Promise<Dashboard> {
      const now = clock();
      const today = studyDayKey(now, tzOffset);
      const shift = dayShiftMinutes(tzOffset);
      const endToday = endOfStudyDay(now, tzOffset);
      const prefs = await settings.get(user.id);

      const [rows, dueDays, answers, stabilities, troubleRows] = await Promise.all([
        progress.dueByDeck(user.id, now, endToday),
        progress.dueByDay(user.id, new Date(endToday.getTime() + (FORECAST_DAYS - 1) * 86_400_000), shift),
        progress.answersByDay(user.id, new Date(now.getTime() - ACTIVITY_DAYS * 86_400_000), shift),
        progress.bestStability(user.id),
        progress.trouble(user.id, new Date(now.getTime() - TROUBLE_DAYS * 86_400_000), 20),
      ]);

      // Group skills per deck, and drop decks that were deleted or hidden.
      const byDeck = new Map<string, typeof rows>();
      for (const r of rows) byDeck.set(r.deckId, [...(byDeck.get(r.deckId) ?? []), r]);
      const deckList: DashboardDeck[] = [];
      for (const [deckId, list] of byDeck) {
        const deck = await decks.getById(deckId);
        if (!deck || deck.moderationStatus === 'hidden') continue;
        const bySkill: DashboardDeck['bySkill'] = {};
        for (const r of list) bySkill[r.skill] = { studied: r.studied, dueNow: r.dueNow };
        const nextSkill = [...list].sort((a, b) => b.dueNow - a.dueNow || SKILL_MODES.indexOf(a.skill) - SKILL_MODES.indexOf(b.skill))[0].skill;
        deckList.push({
          deckId,
          code: deck.code,
          title: deck.title,
          targetLang: deck.targetLang,
          studied: Math.max(...list.map((r) => r.studied)),
          dueNow: list.reduce((n, r) => n + r.dueNow, 0),
          dueToday: list.reduce((n, r) => n + r.dueToday, 0),
          lastStudiedAt: list.reduce((m, r) => (r.lastStudiedAt > m ? r.lastStudiedAt : m), ''),
          bySkill,
          nextSkill,
        });
      }
      deckList.sort((a, b) => b.dueNow - a.dueNow || b.lastStudiedAt.localeCompare(a.lastStudiedAt));

      const perDay = new Map(answers.map((a) => [a.day, a.answers]));
      const answersToday = perDay.get(today) ?? 0;
      const stages = Object.fromEntries(MEMORY_STAGES.map((s) => [s, 0])) as Record<MemoryStage, number>;
      for (const s of stabilities) stages[stageOf(s)]++;

      const trouble: Dashboard['trouble'] = [];
      for (const t of troubleRows) {
        const [card, deck] = await Promise.all([decks.getCard(t.cardId), decks.getById(t.deckId)]);
        if (!card || !deck || card.moderationStatus === 'hidden' || deck.moderationStatus === 'hidden') continue;
        const { leechLapses } = resolveRules(deck.ruleOverrides).memory;
        if (!isTrouble(t, leechLapses)) continue;
        trouble.push({
          cardId: t.cardId,
          deckId: deck.id,
          deckCode: deck.code,
          term: card.term,
          meaning: card.meaning,
          answers: t.answers,
          misses: t.misses,
          lapses: t.lapses,
          leech: t.lapses >= leechLapses,
        });
        if (trouble.length >= 10) break;
      }

      return {
        today,
        totals: {
          words: stabilities.length,
          dueNow: deckList.reduce((n, d) => n + d.dueNow, 0),
          dueToday: deckList.reduce((n, d) => n + d.dueToday, 0),
          answersToday,
        },
        goal: { ...prefs, doneToday: answersToday },
        streak: computeStreak(perDay, today, Math.min(STREAK_MIN_ANSWERS, prefs.dailyGoal)),
        decks: deckList,
        forecast: bucketForecast(dueDays, today, FORECAST_DAYS),
        activity: answers,
        stages,
        trouble,
      };
    },

    /** What a visitor with no session sees: nothing studied yet. */
    async empty(tzOffset: number): Promise<Dashboard> {
      return emptyDashboard(studyDayKey(clock(), tzOffset), { dailyGoal: 20 });
    },

    settings: (user: User) => settings.get(user.id),

    async updateSettings(user: User, input: unknown): Promise<LearnerSettings> {
      return settings.update(user.id, parseOrThrow(settingsSchema, input));
    },
  };
}

export type DashboardService = ReturnType<typeof createDashboardService>;
