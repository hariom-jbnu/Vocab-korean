import { describe, expect, it } from 'vitest';
import { fillMissingReadings, parseCardText } from '../cardText';
import { romanizeKorean } from './romanize';

describe('automatic Korean romanization', () => {
  it('follows Revised Romanization with sound changes', () => {
    expect(romanizeKorean('물')).toBe('mul');
    expect(romanizeKorean('학교')).toBe('hakgyo');
    expect(romanizeKorean('백마')).toBe('baengma');
    expect(romanizeKorean('같이')).toBe('gachi');
    expect(romanizeKorean('잘 지내요?')).toBe('jal jinaeyo?');
  });

  it('skips terms without Hangul and readings too long for a card', () => {
    expect(romanizeKorean('TV')).toBeUndefined();
    expect(romanizeKorean('')).toBeUndefined();
    expect(romanizeKorean('가'.repeat(100))).toBeUndefined();
  });
});

describe('fillMissingReadings', () => {
  const r = (term: string) => (term === '물' ? 'mul' : term === '책' ? 'chaek' : undefined);

  it('fills only empty reading columns and keeps everything else', () => {
    const text = ['# Day 1', '물 | water', '', '책 | book | already | 책을 읽어요. | I read a book.', '가방 | bag |  | 가방이 커요.', 'TV\tTV\t\tex'].join('\n');
    const out = fillMissingReadings(text, (t) => r(t) ?? (t === '가방' ? 'gabang' : undefined));
    expect(out.filled).toBe(2);
    expect(out.text.split('\n')).toEqual(['# Day 1', '물 | water | mul', '', '책 | book | already | 책을 읽어요. | I read a book.', '가방 | bag | gabang | 가방이 커요.', 'TV\tTV\t\tex']);
    expect(parseCardText(out.text).cards.map((c) => c.reading)).toEqual(['mul', 'already', 'gabang', undefined]);
  });

  it('keeps tab-separated lines tab-separated, and leaves broken lines alone', () => {
    expect(fillMissingReadings('물\twater', r).text).toBe('물\twater\tmul');
    expect(fillMissingReadings('물', r)).toEqual({ text: '물', filled: 0 });
  });
});
