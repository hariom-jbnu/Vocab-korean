/**
 * A deck as a file: CSV for spreadsheets, or Anki's plain-text note format.
 * Both read back in through the importer with every column recognised.
 */
import Papa from 'papaparse';
import type { Card } from '../types';

export type ExportFormat = 'csv' | 'anki';

/** Header names chosen so the importer maps every column back to the same field. */
export const EXPORT_COLUMNS = [
  'term',
  'meaning',
  'reading',
  'meaning 2',
  'part of speech',
  'topic',
  'example',
  'example translation',
  'example reading',
  'example 2',
  'example 2 translation',
  'writing prompt',
] as const;

type ExportCard = Pick<Card, 'term' | 'meaning' | 'reading' | 'meaningAlt' | 'pos' | 'topic' | 'examples' | 'writingPrompt'>;

function row(c: ExportCard): string[] {
  const [e1, e2] = c.examples;
  return [
    c.term,
    c.meaning,
    c.reading ?? '',
    c.meaningAlt ?? '',
    c.pos ?? '',
    c.topic ?? '',
    e1?.text ?? '',
    e1?.translation ?? '',
    e1?.reading ?? '',
    e2?.text ?? '',
    e2?.translation ?? '',
    c.writingPrompt ?? '',
  ];
}

/**
 * Cells a spreadsheet would run as a formula get a leading apostrophe.
 * A dash followed by a letter stays, because Korean grammar endings
 * such as "-아요" start that way and are not formulas.
 */
const FORMULA = /^[=+@\t\r]|^-[\d(=+@-]/;

/** CSV with a byte-order mark, so Excel opens Korean and Hindi text correctly. */
export function cardsToCsv(cards: readonly ExportCard[]): string {
  return `﻿${Papa.unparse({ fields: [...EXPORT_COLUMNS], data: cards.map(row) }, { escapeFormulae: FORMULA, newline: '\r\n' })}\r\n`;
}

/** Anki tags cannot contain spaces. The importer turns "_" back into spaces. */
const tag = (topic: string | undefined) => (topic ? topic.trim().replace(/\s+/g, '_') : '');

/**
 * Anki's "Notes in Plain Text" format: tab-separated with header lines that
 * tell Anki the separator and column names. Topics become tags.
 */
export function cardsToAnkiText(cards: readonly ExportCard[]): string {
  const cols = EXPORT_COLUMNS.filter((c) => c !== 'topic');
  const topicAt = EXPORT_COLUMNS.indexOf('topic');
  const data = cards.map((c) => {
    const r = row(c);
    r.splice(topicAt, 1);
    return [...r, tag(c.topic)];
  });
  const header = ['#separator:tab', '#html:false', `#columns:${[...cols, 'tags'].join('\t')}`, `#tags column:${cols.length + 1}`].join('\n');
  return `${header}\n${Papa.unparse(data, { delimiter: '\t', newline: '\n' })}\n`;
}

/** A safe file name: "Korean day 3: Food" → "korean-day-3-food-KD25.csv". */
export function exportFileName(title: string, code: string, format: ExportFormat): string {
  const slug =
    title
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) || 'deck';
  return `${slug}-${code}.${format === 'csv' ? 'csv' : 'txt'}`;
}
