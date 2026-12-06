import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { interleave, koreanPos, mixedOrder, parsePlan, parsePlanPart, partTitle, seededShuffle, toLibraryCard, topicFromHeader } from './koreanPlan';

const PLAN_DIR = fileURLToPath(new URL('../../../../data/plan', import.meta.url));
const realFiles = () => Object.fromEntries(readdirSync(PLAN_DIR).map((n) => [n, readFileSync(join(PLAN_DIR, n), 'utf8')]));

describe('parsing plan files', () => {
  it('reads the eight fields, the #2 marker and the topic', () => {
    const text = `# Source: image/day-3.png "Day 3: Family". Notes.\n눈|nun|बर्फ़|snow|눈이 와요.|बर्फ़ गिर रही है।|눈이 많이 왔어요.|बहुत बर्फ़ गिरी।\n눈#2|nun|आँख|eye|눈이 커요.|आँखें बड़ी हैं।||\n`;
    const { part, problems } = parsePlanPart('day-03.txt', text);
    expect(problems).toEqual([]);
    expect(part).toMatchObject({ id: 'day-03', source: 'image', index: 3, topic: 'Adjectives' });
    expect(part.words.map((w) => [w.key, w.term])).toEqual([
      ['눈', '눈'],
      ['눈#2', '눈'],
    ]);
    expect(part.words[1].examples).toEqual([{ text: '눈이 커요.', translation: 'आँखें बड़ी हैं।' }]);
  });

  it('reports bad lines with their line number instead of dropping them silently', () => {
    const { part, problems } = parsePlanPart('fill-01.txt', '# header\n가게|gage|दुकान\n|x|y|z|a|b|c|d\n');
    expect(part.words).toEqual([]);
    expect(problems).toEqual([
      { part: 'fill-01', line: 2, message: 'expected 8 fields, found 3' },
      { part: 'fill-01', line: 3, message: 'Korean, Hindi and English are required' },
    ]);
  });

  it('falls back to the quoted header for days without a short name', () => {
    expect(topicFromHeader('# Source: x "Day 21: Sports" more')).toBe('Sports');
    expect(topicFromHeader('no header')).toBeUndefined();
  });

  it('orders day files before fill files, by number, and keeps the first copy of a word', () => {
    const line = (k: string) => `${k}|r|h|e|a|b|c|d`;
    const { parts, words } = parsePlan({ 'fill-02.txt': line('C'), 'day-10.txt': line('B'), 'day-2.txt': `${line('A')}\n${line('B')}`, 'notes.md': 'x' });
    expect(parts.map((p) => p.id)).toEqual(['day-2', 'day-10', 'fill-02']);
    expect(words.map((w) => w.key)).toEqual(['A', 'B', 'C']);
    expect(parts[1].words).toEqual([]);
  });
});

describe('the real 2,000-word list', () => {
  const plan = parsePlan(realFiles());

  it('has 2,000 unique words in 29 parts and no bad lines', () => {
    expect(plan.problems).toEqual([]);
    expect(plan.words).toHaveLength(2000);
    expect(new Set(plan.words.map((w) => w.key)).size).toBe(2000);
    expect(plan.parts).toHaveLength(29);
  });

  it('gives every word a reading, both meanings and two examples with translations', () => {
    for (const w of plan.words) {
      expect(w.reading, w.key).not.toBe('');
      expect(w.examples, w.key).toHaveLength(2);
      for (const e of w.examples) expect(e.translation, w.key).toBeTruthy();
    }
  });

  it('mixes image and common words evenly and never clusters a topic', () => {
    const order = mixedOrder(plan.words);
    expect(order).toHaveLength(2000);
    expect(new Set(order.map((w) => w.key)).size).toBe(2000);
    // The first 100 words hold about the same share of image words as the whole list.
    const share = order.slice(0, 100).filter((w) => w.source === 'image').length;
    expect(share).toBeGreaterThan(40);
    expect(share).toBeLessThan(60);
    // No five words in a row share a topic.
    let run = 1;
    for (let i = 1; i < order.length; i++) {
      run = order[i].topic && order[i].topic === order[i - 1].topic ? run + 1 : 1;
      expect(run).toBeLessThan(5);
    }
    // Same seed, same order: re-imports keep the order learners already follow.
    expect(mixedOrder(plan.words).map((w) => w.key)).toEqual(order.map((w) => w.key));
  });

  it('becomes cards with Hindi first and English second', () => {
    const water = plan.words.find((w) => w.key === '물')!;
    expect(toLibraryCard(water)).toMatchObject({ term: '물', reading: 'mul', meaning: 'पानी', meaningAlt: 'water', pos: 'noun', topic: 'First 100 words' });
    expect(partTitle(plan.parts[0])).toBe('Korean day 1: First 100 words');
    expect(partTitle(plan.parts[20])).toBe('Korean common words 1');
  });
});

describe('helpers', () => {
  it('guesses the part of speech from the English gloss', () => {
    expect(koreanPos('가다', 'to go')).toBe('verb');
    expect(koreanPos('예쁘다', 'pretty')).toBe('adjective');
    expect(koreanPos('피곤하다', 'to be tired')).toBe('adjective');
    expect(koreanPos('가끔', 'sometimes')).toBe('other');
    expect(koreanPos('빨리', 'quickly, fast')).toBe('other');
    expect(koreanPos('학교', 'school')).toBe('noun');
  });

  it('shuffles deterministically and interleaves evenly', () => {
    expect(seededShuffle([1, 2, 3, 4, 5], 7)).toEqual(seededShuffle([1, 2, 3, 4, 5], 7));
    expect(seededShuffle([1, 2, 3, 4, 5], 7).sort()).toEqual([1, 2, 3, 4, 5]);
    expect(interleave<string | number>(['a', 'b'], [1, 2, 3, 4])).toEqual([1, 'a', 2, 3, 'b', 4]);
  });
});
