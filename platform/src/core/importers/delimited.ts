/**
 * CSV, TSV and Anki "Notes in Plain Text" files into an import table.
 *
 * Papa Parse does the hard part of CSV (quotes, commas and line breaks inside
 * cells). Around it this reads Anki's file headers (#separator:, #html:,
 * #columns:, #tags column:), notices a header row, and cleans HTML out of
 * fields so a card never shows "<br>".
 */
import Papa from 'papaparse';
import { fieldToText, looksLikeHtml } from './html';
import { looksLikeColumnName, type FieldRole, type ImportTable } from './table';

/** Rows read from one file. Larger lists are cut, with a note. */
export const MAX_IMPORT_ROWS = 20_000;
/** Characters read from one file (about 8 MB of Korean text). */
export const MAX_IMPORT_CHARS = 8_000_000;

const NAMED_SEPARATORS: Record<string, string> = { comma: ',', semicolon: ';', tab: '\t', space: ' ', pipe: '|', colon: ':' };
const SEPARATOR_NAMES: Record<string, string> = { ',': 'commas', ';': 'semicolons', '\t': 'tabs', ' ': 'spaces', '|': '"|" bars', ':': 'colons' };

export interface DelimitedTable extends ImportTable {
  /** The separator that was used, for the "Read as ..." note. */
  separator: string;
  html: boolean;
}

export class ImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImportError';
  }
}

/** "korean_food-words.v2.csv" → "korean food words v2" */
export function titleFromFileName(name: string | undefined): string | undefined {
  if (!name) return undefined;
  const t = name
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/[_.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return t ? t.slice(0, 80) : undefined;
}

interface FileHeaders {
  separator?: string;
  html?: boolean;
  columns?: string;
  hints: Record<number, FieldRole>;
  body: string;
}

/** Anki writes settings as "#key:value" lines before the first note. */
function readHeaders(text: string): FileHeaders {
  const lines = text.split(/\r?\n/);
  const out: FileHeaders = { hints: {}, body: '' };
  let i = 0;
  for (; i < lines.length; i++) {
    const m = /^#([a-z ]+):(.*)$/i.exec(lines[i]);
    if (!m) break;
    const key = m[1].trim().toLowerCase();
    const value = m[2].trim();
    if (key === 'separator') out.separator = NAMED_SEPARATORS[value.toLowerCase()] ?? (value.length === 1 ? value : undefined);
    else if (key === 'html') out.html = value.toLowerCase() === 'true';
    else if (key === 'columns') out.columns = value;
    else if (key === 'tags column') setHint(out.hints, value, 'topic');
    else if (key === 'notetype column' || key === 'deck column' || key === 'guid column') setHint(out.hints, value, 'ignore');
  }
  out.body = lines.slice(i).join('\n');
  return out;
}

function setHint(hints: Record<number, FieldRole>, oneBased: string, role: FieldRole) {
  const n = Number.parseInt(oneBased, 10);
  if (Number.isInteger(n) && n >= 1 && n <= 100) hints[n - 1] = role;
}

export function parseDelimited(input: string, opts: { fileName?: string } = {}): DelimitedTable {
  if (input.length > MAX_IMPORT_CHARS) throw new ImportError('This file is too large. Split it into smaller files of up to 20,000 words.');
  const text = input.replace(/^﻿/, '');
  const head = readHeaders(text);
  const tsvName = /\.tsv$/i.test(opts.fileName ?? '');
  const delimiter = head.separator ?? (tsvName ? '\t' : '');

  const parsed = Papa.parse<string[]>(head.body, {
    delimiter,
    delimitersToGuess: ['\t', ',', ';', '|'],
    skipEmptyLines: 'greedy',
    comments: '#',
  });
  const fatal = parsed.errors.find((e) => e.type === 'Quotes');
  if (fatal && !parsed.data.length) throw new ImportError(`Could not read the file: ${fatal.message} (row ${(fatal.row ?? 0) + 1}).`);

  let rows = parsed.data.map((r) => r.map((c) => c.trim()));
  rows = rows.filter((r) => r.some(Boolean));
  if (!rows.length) throw new ImportError('The file has no rows to import.');

  const separator = parsed.meta.delimiter;
  const width = Math.max(...rows.slice(0, 1000).map((r) => r.length));
  if (width < 2) throw new ImportError('Each row needs at least a word and its meaning in separate columns. Use commas, tabs or "|" between them.');

  const html = head.html ?? rows.slice(0, 500).some((r) => r.some(looksLikeHtml));
  // Undo the apostrophe a spreadsheet export puts before "=", "+", "-" or "@" to stop formulas.
  const clean = (c: string) => fieldToText(c.replace(/^'(?=[=+\-@])/, ''), { html });

  let columns: string[];
  let named = false;
  if (head.columns) {
    columns = head.columns.split(separator).map((c) => c.trim());
    named = true;
  } else {
    const first = rows[0];
    const known = first.filter(looksLikeColumnName).length;
    if (known >= Math.min(2, first.filter(Boolean).length) && known > 0) {
      columns = first.map((c, i) => clean(c) || `Column ${i + 1}`);
      rows = rows.slice(1);
      named = true;
    } else {
      columns = [];
    }
  }
  const total = Math.max(width, columns.length);
  for (let i = columns.length; i < total; i++) columns.push(`Column ${i + 1}`);
  for (const [k, role] of Object.entries(head.hints)) if (role === 'topic' && columns[Number(k)]?.startsWith('Column ')) columns[Number(k)] = 'Tags';

  const notes: string[] = [`Read as columns separated by ${SEPARATOR_NAMES[separator] ?? `"${separator}"`}.`];
  if (named) notes.push('The first row has column names.');
  if (html) notes.push('Removed HTML formatting from the fields.');
  if (rows.length > MAX_IMPORT_ROWS) {
    notes.push(`Only the first ${MAX_IMPORT_ROWS.toLocaleString('en')} of ${rows.length.toLocaleString('en')} rows were read.`);
    rows = rows.slice(0, MAX_IMPORT_ROWS);
  }

  return {
    columns,
    rows: rows.map((r) => Array.from({ length: total }, (_, i) => clean(r[i] ?? ''))),
    named,
    title: titleFromFileName(opts.fileName),
    notes,
    hints: head.hints,
    separator,
    html,
  };
}
