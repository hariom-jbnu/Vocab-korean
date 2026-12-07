import { convertQwertyToHangul } from 'es-hangul';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { alignUnits, explainSyllable } from './diff';
import { getScriptAdapter, setKoreanKeyboard } from './index';

const ko = getScriptAdapter({ script: 'Hang', direction: 'ltr', readingLabel: 'Romanization' });
const es = getScriptAdapter({ script: 'Latn', direction: 'ltr', readingLabel: 'Pronunciation' });
const kinds = (d: { parts: { kind: string }[] }) => d.parts.map((p) => p.kind).join(' ');

describe('alignUnits', () => {
  it('pairs equal units and marks inserts and deletes', () => {
    expect(alignUnits(['a', 'b', 'c'], ['a', 'c'])).toEqual([{ want: 'a', got: 'a' }, { want: 'b' }, { want: 'c', got: 'c' }]);
    expect(alignUnits(['a'], ['a', 'x'])).toEqual([{ want: 'a', got: 'a' }, { got: 'x' }]);
    expect(alignUnits([], [])).toEqual([]);
  });
});

describe('Hangul spelling feedback', () => {
  it('names the letter inside the block that was wrong', () => {
    const d = ko.explain('가방', '가밤', false);
    expect(kinds(d)).toBe('same wrong');
    expect(d.notes).toEqual(['방 (you wrote 밤): final consonant ㅇ, not ㅁ.']);
    expect(ko.explain('학교', '하교', false).notes[0]).toBe('학 (you wrote 하): add the final consonant ㄱ.');
    expect(ko.explain('바다', '받아', false).notes[0]).toBe('바 (you wrote 받): no final consonant (not ㄷ).');
    expect(ko.explain('친구', '칭구', false).notes[0]).toMatch(/final consonant ㄴ, not ㅇ/);
    expect(explainSyllable('꿈', '굼')).toBe('꿈 (you wrote 굼): first consonant ㄲ, not ㄱ.');
  });

  it('explains vowels that sound alike', () => {
    expect(ko.explain('개', '게', false).notes[0]).toBe('개 (you wrote 게): vowel ㅐ, not ㅔ. ㅐ and ㅔ sound almost the same today, but the spelling differs.');
  });

  it('shows missing and extra blocks, and keeps spaces without grading them', () => {
    const missing = ko.explain('안녕하세요', '안녕세요', false);
    expect(kinds(missing)).toBe('same same missing same same');
    expect(missing.notes).toEqual(['Missing: 하.']);
    expect(kinds(ko.explain('사과', '사과요', false))).toBe('same same extra');
    expect(ko.explain('사과', '사과요', false).notes).toEqual(['Not in the word: 요.']);
    const spaced = ko.explain('잘 지내요.', '잘지내요', false);
    expect(kinds(spaced)).toBe('same space same same same');
    expect(spaced.notes).toEqual([]);
  });

  it('flags Latin letters as the wrong script before the keyboard reader loads', () => {
    expect(ko.compare('가방', 'rkqkd', false)).toEqual({ correct: false, nearMiss: false, wrongScript: true });
  });

  describe('with the keyboard reader', () => {
    beforeAll(() => setKoreanKeyboard(convertQwertyToHangul));
    afterAll(() => setKoreanKeyboard(null));

    it('reads Latin keys typed on a Korean layout', () => {
      expect(ko.compare('가방', 'rkqkd', false)).toEqual({ correct: true, nearMiss: false, readAs: '가방' });
      expect(ko.compare('까치', 'Rkcl', false)).toMatchObject({ correct: true, readAs: '까치' });
      expect(ko.compare('가방', 'rkqka', false)).toEqual({ correct: false, nearMiss: true, readAs: '가밤' });
      // Romanization is not the Korean word: wrong, with a hint to switch the keyboard.
      expect(ko.compare('가방', 'gabang', false)).toEqual({ correct: false, nearMiss: false, wrongScript: true });
      // A Latin answer in a Hangul deck (a loanword written in Latin letters) is compared as typed.
      expect(ko.compare('TV', 'TV', false)).toEqual({ correct: true, nearMiss: false });
      expect(ko.compare('TV', 'xb', false)).toEqual({ correct: false, nearMiss: false });
    });
  });
});

describe('Latin-script spelling feedback', () => {
  it('lines letters up and explains accents in strict mode', () => {
    const d = es.explain('gracias', 'grasias', false);
    expect(kinds(d)).toBe('same same same wrong same same same');
    expect(d.notes).toEqual(['c, not s.']);
    expect(es.explain('estación', 'estacion', true).notes).toEqual(['ó, not o: mind the accent.']);
    expect(kinds(es.explain('estación', 'estacion', false))).not.toContain('wrong');
  });

  it('counts a missing space and explains against the nearest accepted answer', () => {
    expect(es.explain('thank you', 'thankyou', false).notes).toEqual(['Missing: a space.']);
    const d = es.explain('to see, to watch', 'to wach', false);
    expect(d.parts.map((p) => p.want).join('')).toBe('to watch');
    expect(d.notes).toEqual(['Missing: t.']);
  });
});
