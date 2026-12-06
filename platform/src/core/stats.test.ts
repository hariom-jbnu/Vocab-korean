import { describe, expect, it } from 'vitest';
import { addDays, bucketForecast, computeStreak, dayShiftMinutes, daysBetween, endOfStudyDay, isTrouble, stageOf, studyDayKey } from './stats';

const IST = -330; // India: UTC+5:30
const NY = 300; // New York in winter: UTC-5

describe('study days', () => {
  it('start at 4 a.m. local time', () => {
    // 2026-12-06 22:00 UTC is 03:30 on the 7th in India: still the 6th's study day.
    expect(studyDayKey(new Date('2026-12-06T22:00:00Z'), IST)).toBe('2026-12-06');
    // 22:31 UTC is 04:01 in India: the 7th.
    expect(studyDayKey(new Date('2026-12-06T22:31:00Z'), IST)).toBe('2026-12-07');
    // New York: 2026-12-07 08:30 UTC is 03:30 local on the 7th, so still the 6th.
    expect(studyDayKey(new Date('2026-12-07T08:30:00Z'), NY)).toBe('2026-12-06');
    expect(dayShiftMinutes(IST)).toBe(90);
  });

  it('end at the next 4 a.m. local', () => {
    expect(endOfStudyDay(new Date('2026-12-06T10:00:00Z'), IST).toISOString()).toBe('2026-12-06T22:30:00.000Z');
    expect(endOfStudyDay(new Date('2026-12-06T10:00:00Z'), 0).toISOString()).toBe('2026-12-07T04:00:00.000Z');
  });

  it('ignores absurd offsets', () => {
    expect(studyDayKey(new Date('2026-12-06T12:00:00Z'), Number.NaN)).toBe('2026-12-06');
    expect(dayShiftMinutes(99999)).toBe(-840 - 240);
  });

  it('adds and counts days across months', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(daysBetween('2026-11-28', '2026-12-03')).toBe(5);
  });
});

describe('streak', () => {
  const days = (...list: string[]) => new Map(list.map((d) => [d, 10]));

  it('counts consecutive days up to today', () => {
    const s = computeStreak(days('2026-12-04', '2026-12-05', '2026-12-06'), '2026-12-06');
    expect(s).toMatchObject({ current: 3, best: 3, todayCounts: true, frozen: [] });
  });

  it('keeps yesterday’s streak until today ends', () => {
    expect(computeStreak(days('2026-12-04', '2026-12-05'), '2026-12-06')).toMatchObject({ current: 2, todayCounts: false });
  });

  it('forgives one missed day a week (the forgiven day keeps the streak but does not add to it)', () => {
    const s = computeStreak(days('2026-12-01', '2026-12-02', '2026-12-04', '2026-12-05', '2026-12-06'), '2026-12-06');
    expect(s.current).toBe(5);
    expect(s.frozen).toEqual(['2026-12-03']);
  });

  it('breaks on two missed days in a row', () => {
    expect(computeStreak(days('2026-12-01', '2026-12-02', '2026-12-05', '2026-12-06'), '2026-12-06').current).toBe(2);
  });

  it('remembers the best streak', () => {
    const s = computeStreak(days('2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-12-06'), '2026-12-06');
    expect(s.current).toBe(1);
    expect(s.best).toBe(4);
  });

  it('needs the minimum answers on a day', () => {
    const m = new Map([
      ['2026-12-05', 10],
      ['2026-12-06', 2],
    ]);
    expect(computeStreak(m, '2026-12-06', 5)).toMatchObject({ current: 1, todayCounts: false });
  });
});

describe('forecast', () => {
  it('folds overdue reviews into today and keeps empty days', () => {
    const f = bucketForecast(
      [
        { day: '2026-12-01', count: 4 },
        { day: '2026-12-06', count: 3 },
        { day: '2026-12-08', count: 2 },
        { day: '2026-12-30', count: 9 },
      ],
      '2026-12-06',
      4
    );
    expect(f).toEqual([
      { day: '2026-12-06', count: 7 },
      { day: '2026-12-07', count: 0 },
      { day: '2026-12-08', count: 2 },
      { day: '2026-12-09', count: 0 },
    ]);
  });
});

describe('memory stages and trouble words', () => {
  it('maps stability to stages', () => {
    expect([0.2, 1, 20.9, 21, 179, 180, 900].map(stageOf)).toEqual(['learning', 'young', 'young', 'mature', 'mature', 'mastered', 'mastered']);
  });

  it('flags leeches and words missed half the time', () => {
    expect(isTrouble({ answers: 10, misses: 1, lapses: 8 })).toBe(true);
    expect(isTrouble({ answers: 4, misses: 2, lapses: 0 })).toBe(true);
    expect(isTrouble({ answers: 5, misses: 2, lapses: 0 })).toBe(false);
    expect(isTrouble({ answers: 1, misses: 1, lapses: 0 })).toBe(false);
  });
});
