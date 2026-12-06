import { describe, expect, it } from 'vitest';
import { fieldToText, looksLikeHtml, soundRefs } from './html';
import { ImportError, parseDelimited, titleFromFileName } from './delimited';
import { chunkCards, partTitle, guessLangFromText, guessMapping, guessRole, mappingProblem, normalizePos, tableToCards, topicFromTags, type ImportTable } from './table';
import { cardsToAnkiText, cardsToCsv, exportFileName } from './export';

describe('fieldToText: Anki and spreadsheet fields become one clean line', () => {
  it('turns line breaks into "; " and drops tags, entities, sounds and furigana', () => {
    expect(fieldToText('to eat<br>to consume')).toBe('to eat; to consume');
    expect(fieldToText('<div>물</div><div>water&nbsp;&amp; drink</div>')).toBe('물; water & drink');
    expect(fieldToText('먹다 [sound:meokda.mp3]')).toBe('먹다');
    expect(fieldToText('<ruby>漢字<rt>かんじ</rt></ruby>')).toBe('漢字');
    expect(fieldToText('&#54620;&#xAD6D;')).toBe('한국');
    expect(fieldToText('<b>bold</b> <script>alert(1)</script>x')).toBe('bold x');
  });

  it('keeps cloze answers and leaves plain text with a "<" alone', () => {
    expect(fieldToText('저는 {{c1::학교::school}}에 가요')).toBe('저는 학교에 가요');
    expect(fieldToText('a < b and c > d')).toBe('a < b and c > d');
    expect(looksLikeHtml('a < b')).toBe(false);
    expect(looksLikeHtml('a<br>b')).toBe(true);
  });

  it('lists sound files', () => {
    expect(soundRefs('[sound:a.mp3] x [sound: b.ogg ]')).toEqual(['a.mp3', 'b.ogg']);
  });
});

describe('guessRole and guessMapping', () => {
  it('knows common header names in English and Korean', () => {
    expect(guessRole('Front')).toBe('term');
    expect(guessRole('Back')).toBe('meaning');
    expect(guessRole('Romanization')).toBe('reading');
    expect(guessRole('Example Sentence')).toBe('example');
    expect(guessRole('Example_Translation')).toBe('exampleTranslation');
    expect(guessRole('Sentence 2 English')).toBe('example2Translation');
    expect(guessRole('단어')).toBe('term');
    expect(guessRole('뜻')).toBe('meaning');
    expect(guessRole('Audio')).toBe('ignore');
    expect(guessRole('Word Audio')).toBe('ignore');
    expect(guessRole('Frequency')).toBe('ignore');
    expect(guessRole('Something else')).toBeUndefined();
  });

  it('maps language-named columns: the non-Latin one is the word, the rest are meanings', () => {
    const table: ImportTable = {
      columns: ['English', 'Korean', 'Hindi'],
      rows: [
        ['water', '물', 'पानी'],
        ['rice', '밥', 'चावल'],
      ],
      named: true,
    };
    expect(guessMapping(table)).toEqual(['meaning', 'term', 'meaningAlt']);
  });

  it('a second meaning or example column becomes the "2" field', () => {
    const table: ImportTable = { columns: ['Word', 'Meaning', 'Meaning', 'Example', 'Example'], rows: [], named: true };
    expect(guessMapping(table)).toEqual(['term', 'meaning', 'meaningAlt', 'example', 'example2']);
  });

  it('unknown names fall back to word then meaning', () => {
    const table: ImportTable = { columns: ['Field 1', 'Field 2', 'Audio'], rows: [['물', 'water', '']], named: true };
    expect(guessMapping(table)).toEqual(['term', 'meaning', 'ignore']);
  });

  it('unnamed columns follow the card text order, and a word column in another script moves first', () => {
    const plain: ImportTable = { columns: ['Column 1', 'Column 2', 'Column 3'], rows: [['물', 'water', 'mul']], named: false };
    expect(guessMapping(plain)).toEqual(['term', 'meaning', 'reading']);
    const flipped: ImportTable = {
      columns: ['Column 1', 'Column 2'],
      rows: [
        ['water', '물'],
        ['rice', '밥'],
      ],
      named: false,
    };
    expect(guessMapping(flipped)).toEqual(['meaning', 'term']);
  });

  it('applies hints from the file before guessing', () => {
    const table: ImportTable = { columns: ['Column 1', 'Column 2', 'Column 3'], rows: [['물', 'water', 'food']], named: false, hints: { 2: 'topic' } };
    expect(guessMapping(table)).toEqual(['term', 'meaning', 'topic']);
  });

  it('mappingProblem explains what is missing', () => {
    expect(mappingProblem(['meaning', 'ignore'])).toMatch(/word/);
    expect(mappingProblem(['term', 'ignore'])).toMatch(/meaning/);
    expect(mappingProblem(['term', 'meaning', 'meaning'])).toMatch(/Two columns/);
    expect(mappingProblem(['term', 'meaning', 'ignore', 'ignore'])).toBeNull();
  });
});

describe('tableToCards', () => {
  it('builds cards with examples, normalised part of speech and tag topics', () => {
    const table = {
      columns: ['Word', 'Meaning', 'POS', 'Example', 'Example translation', 'Tags'],
      rows: [
        ['먹다', 'to eat', 'v.', '밥을 먹어요.', 'I eat rice.', 'korean::lesson_03 food'],
        ['물', 'water', '명사', '', '', ''],
      ],
    };
    const r = tableToCards(table, ['term', 'meaning', 'pos', 'example', 'exampleTranslation', 'topic']);
    expect(r.cards).toEqual([
      { term: '먹다', meaning: 'to eat', pos: 'verb', topic: 'lesson 03', examples: [{ text: '밥을 먹어요.', translation: 'I eat rice.' }] },
      { term: '물', meaning: 'water', pos: 'noun', examples: [] },
    ]);
    expect(r.skipped).toEqual([]);
  });

  it('skips rows without a word or meaning, cuts long meanings and counts repeats', () => {
    const long = 'x'.repeat(400);
    const r = tableToCards(
      {
        columns: ['a', 'b'],
        rows: [
          ['물', 'water'],
          ['', 'nothing'],
          ['밥', ''],
          ['물', long],
          ['', ''],
        ],
      },
      ['term', 'meaning'],
    );
    expect(r.cards).toHaveLength(2);
    expect(r.cards[1].meaning).toHaveLength(300);
    expect(r.cards[1].meaning.endsWith('…')).toBe(true);
    expect(r.shortened).toBe(1);
    expect(r.duplicates).toBe(1);
    expect(r.skipped.map((s) => s.row)).toEqual([2, 3]);
  });

  it('skips words longer than the card limit', () => {
    const r = tableToCards({ columns: ['a', 'b'], rows: [['가'.repeat(121), 'long']] }, ['term', 'meaning']);
    expect(r.cards).toHaveLength(0);
    expect(r.skipped[0].reason).toMatch(/longer than 120/);
  });

  it('helpers', () => {
    expect(normalizePos('ADJ')).toBe('adjective');
    expect(normalizePos('')).toBeUndefined();
    expect(topicFromTags('Korean::TOPIK_I::Food extra')).toBe('Food');
    expect(chunkCards([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunkCards([5, 5, 5, 1, 9], 10, 10, (n) => n)).toEqual([[5, 5], [5, 1], [9]]);
    expect(partTitle('Food', 1, 3)).toBe('Food (2 of 3)');
    expect(partTitle('x'.repeat(90), 0, 2)).toHaveLength(80);
    expect(partTitle('Food', 0, 1)).toBe('Food');
  });
});

describe('guessLangFromText', () => {
  it('finds the language from the script', () => {
    expect(guessLangFromText(['물', '밥', '학교'])).toBe('ko');
    expect(guessLangFromText(['食べる', 'みず', '学校'])).toBe('ja');
    expect(guessLangFromText(['学校', '水'])).toBe('zh');
    expect(guessLangFromText(['पानी', 'दोस्त'])).toBe('hi');
    expect(guessLangFromText(['bonjour', 'merci'])).toBeUndefined();
    expect(guessLangFromText([])).toBeUndefined();
  });
});

describe('parseDelimited', () => {
  it('reads CSV with quotes, commas and line breaks inside cells, and a header row', () => {
    const t = parseDelimited('Word,Meaning,Example\n물,"water, drink","물 좀\n주세요."\n밥,rice,\n', { fileName: 'food_words.csv' });
    expect(t.named).toBe(true);
    expect(t.columns).toEqual(['Word', 'Meaning', 'Example']);
    expect(t.rows).toEqual([
      ['물', 'water, drink', '물 좀; 주세요.'],
      ['밥', 'rice', ''],
    ]);
    expect(t.separator).toBe(',');
    expect(t.title).toBe('food words');
  });

  it('reads the pipe format and tabs without a header', () => {
    const pipes = parseDelimited('물 | water | mul\n밥 | rice | bap');
    expect(pipes.named).toBe(false);
    expect(pipes.separator).toBe('|');
    expect(pipes.rows[1]).toEqual(['밥', 'rice', 'bap']);
    const tabs = parseDelimited('물\twater\n밥\trice', { fileName: 'x.tsv' });
    expect(tabs.separator).toBe('\t');
    expect(tabs.columns).toEqual(['Column 1', 'Column 2']);
  });

  it("follows Anki's #separator, #html, #columns and #tags column headers", () => {
    const text = '#separator:tab\n#html:true\n#tags column:3\n먹다\tto eat<br>to consume\tlesson_1\n물\twater\t\n';
    const t = parseDelimited(text);
    expect(t.html).toBe(true);
    expect(t.columns).toEqual(['Column 1', 'Column 2', 'Tags']);
    expect(t.rows[0]).toEqual(['먹다', 'to eat; to consume', 'lesson_1']);
    expect(guessMapping(t)).toEqual(['term', 'meaning', 'topic']);

    const named = parseDelimited('#separator:Semicolon\n#columns:Front;Back\n물;water\n');
    expect(named.named).toBe(true);
    expect(named.columns).toEqual(['Front', 'Back']);
    expect(named.rows).toEqual([['물', 'water']]);
  });

  it('strips a byte-order mark and skips comment lines', () => {
    const t = parseDelimited('﻿term,meaning\n# a note\n물,water\n');
    expect(t.columns).toEqual(['term', 'meaning']);
    expect(t.rows).toEqual([['물', 'water']]);
  });

  it('refuses a file with only one column or no rows', () => {
    expect(() => parseDelimited('물\n밥\n')).toThrow(ImportError);
    expect(() => parseDelimited('\n\n')).toThrow(/no rows/);
  });

  it('titleFromFileName', () => {
    expect(titleFromFileName('TOPIK_I.vocab.txt')).toBe('TOPIK I vocab');
    expect(titleFromFileName(undefined)).toBeUndefined();
  });
});

describe('export round trip', () => {
  const cards = [
    {
      term: '먹다',
      meaning: 'to eat, to consume',
      reading: 'meokda',
      meaningAlt: 'खाना',
      pos: 'verb',
      topic: 'Food and drink',
      examples: [
        { text: '밥을 "먹어요".', translation: 'I eat rice.', reading: 'babeul meogeoyo' },
        { text: '같이 먹자.', translation: "Let's eat." },
      ],
      writingPrompt: 'Write about lunch',
    },
    { term: '-아요', meaning: 'polite ending', examples: [] },
    { term: '=SUM(1)', meaning: 'not a formula', examples: [] },
  ];

  it('CSV reads back to the same cards, with formulas defused', () => {
    const csv = cardsToCsv(cards);
    expect(csv.startsWith('﻿term,meaning,reading,meaning 2')).toBe(true);
    expect(csv).toContain(`"'=SUM(1)"`);
    expect(csv).toContain('-아요,polite ending');
    const t = parseDelimited(csv, { fileName: 'deck.csv' });
    const mapping = guessMapping(t);
    expect(mappingProblem(mapping)).toBeNull();
    expect(tableToCards(t, mapping).cards).toEqual(cards);
  });

  it('Anki text reads back too, with the topic as a tag', () => {
    const txt = cardsToAnkiText(cards);
    expect(txt.split('\n').slice(0, 4)).toEqual([
      '#separator:tab',
      '#html:false',
      '#columns:term\tmeaning\treading\tmeaning 2\tpart of speech\texample\texample translation\texample reading\texample 2\texample 2 translation\twriting prompt\ttags',
      '#tags column:12',
    ]);
    expect(txt).toContain('Food_and_drink');
    const t = parseDelimited(txt);
    const back = tableToCards(t, guessMapping(t)).cards;
    expect(back[0]).toEqual(cards[0]);
    expect(back[2].term).toBe('=SUM(1)');
  });

  it('file names are safe', () => {
    expect(exportFileName('Korean day 3: Food', 'KD25', 'csv')).toBe('korean-day-3-food-KD25.csv');
    expect(exportFileName('한국어', 'AB12', 'anki')).toBe('deck-AB12.txt');
  });
});
