/**
 * Learner statistics as pure functions over plain numbers and day keys, so
 * the same code runs on the server, in tests and in the browser.
 *
 * Time zones: the browser sends its UTC offset (Date.getTimezoneOffset(),
 * e.g. -330 for India). A study day starts at 4 a.m. local time, like Anki,
 * so a late-night session still counts for the day it started.
 */

export const DAY_ROLLOVER_HOUR = 4;
export const DAY_MS = 86_400_000;

/** getTimezoneOffset() values are between -14 h and +12 h. */
export function clampOffset(minutes: number): number {
  if (!Number.isFinite(minutes)) return 0;
  return Math.max(-840, Math.min(840, Math.round(minutes)));
}

/**
 * Minutes to add to a UTC time so that its UTC calendar date is the study day.
 * India (offset -330): +330 to reach local time, -240 for the 4 a.m. rollover = +90.
 */
export function dayShiftMinutes(tzOffset: number, rolloverHour = DAY_ROLLOVER_HOUR): number {
  return -clampOffset(tzOffset) - rolloverHour * 60;
}

/** The study day of a moment, e.g. "2026-12-06". */
export function studyDayKey(at: Date | number, tzOffset: number, rolloverHour = DAY_ROLLOVER_HOUR): string {
  const t = typeof at === 'number' ? at : at.getTime();
  return new Date(t + dayShiftMinutes(tzOffset, rolloverHour) * 60_000).toISOString().slice(0, 10);
}

/** The moment the current study day ends (4 a.m. local the next day). */
export function endOfStudyDay(at: Date, tzOffset: number, rolloverHour = DAY_ROLLOVER_HOUR): Date {
  const key = studyDayKey(at, tzOffset, rolloverHour);
  return new Date(Date.parse(`${key}T00:00:00Z`) + DAY_MS - dayShiftMinutes(tzOffset, rolloverHour) * 60_000);
}

/** "2026-12-06" + 1 -> "2026-12-07". */
export function addDays(key: string, n: number): string {
  return new Date(Date.parse(`${key}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

/** Whole days from a to b ("2026-12-01" -> "2026-12-06" is 5). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
}

/* ---------------- Streak ---------------- */

export interface StreakInfo {
  /** Days in the current streak (today included once it counts). */
  current: number;
  /** Longest streak in the data. */
  best: number;
  /** Today already has enough answers. */
  todayCounts: boolean;
  /** Missed days forgiven by the weekly freeze. */
  frozen: string[];
}

/**
 * A forgiving streak (ported from the Korean app): a short session keeps it
 * alive, and one missed day in any 7 is forgiven if the learner studied the
 * day before. It is not broken until today ends, so until the learner
 * studies today it shows yesterday's count.
 */
export function computeStreak(answersPerDay: ReadonlyMap<string, number>, today: string, minAnswers = 1): StreakInfo {
  const counts = (day: string) => (answersPerDay.get(day) ?? 0) >= minAnswers;
  const walk = (from: string, startCount: number) => {
    let current = startCount;
    const frozen: string[] = [];
    let lastFreeze = -Infinity;
    for (let i = 1; i < 3650; i++) {
      const day = addDays(from, -i);
      if (counts(day)) {
        current++;
        continue;
      }
      if (i - lastFreeze >= 7 && current > 0 && counts(addDays(day, -1))) {
        lastFreeze = i;
        frozen.push(day);
        continue;
      }
      break;
    }
    return { current, frozen };
  };

  const todayCounts = counts(today);
  const { current, frozen } = walk(today, todayCounts ? 1 : 0);

  // Best: the longest run ending on any studied day (same forgiveness rule).
  let best = current;
  for (const day of answersPerDay.keys()) {
    if (!counts(day) || day > today || counts(addDays(day, 1))) continue; // only run ends
    best = Math.max(best, walk(day, 1).current);
  }
  return { current, best, todayCounts, frozen };
}

/* ---------------- Forecast ---------------- */

/**
 * Reviews due per study day for the next `days` days, starting today.
 * Anything overdue counts for today.
 */
export function bucketForecast(rows: readonly { day: string; count: number }[], today: string, days: number): { day: string; count: number }[] {
  const out = Array.from({ length: days }, (_, i) => ({ day: addDays(today, i), count: 0 }));
  for (const r of rows) {
    const i = Math.max(0, daysBetween(today, r.day));
    if (i < days) out[i].count += r.count;
  }
  return out;
}

/* ---------------- Memory stages ---------------- */

export type MemoryStage = 'learning' | 'young' | 'mature' | 'mastered';
export const MEMORY_STAGES: readonly MemoryStage[] = ['learning', 'young', 'mature', 'mastered'];

/**
 * Stages from FSRS stability (days until recall drops to 90%), like Anki's
 * young/mature split at 21 days and WaniKani's named levels:
 *   learning  under 1 day: just met or just forgotten
 *   young     1 to 21 days
 *   mature    21 to 180 days
 *   mastered  half a year or more
 */
export const STAGE_LIMITS = { young: 1, mature: 21, mastered: 180 } as const;

export function stageOf(stability: number): MemoryStage {
  if (stability >= STAGE_LIMITS.mastered) return 'mastered';
  if (stability >= STAGE_LIMITS.mature) return 'mature';
  if (stability >= STAGE_LIMITS.young) return 'young';
  return 'learning';
}

/** A word that keeps slipping: forgotten after being learned 8+ times (Anki's leech), or missed in half its recent answers. */
export const LEECH_LAPSES = 8;
/** `leechLapses` is the deck's own threshold (a teacher rule, 8 by default). */
export function isTrouble(t: { answers: number; misses: number; lapses: number }, leechLapses = LEECH_LAPSES): boolean {
  return t.lapses >= leechLapses || (t.misses >= 2 && t.misses * 2 >= t.answers);
}
