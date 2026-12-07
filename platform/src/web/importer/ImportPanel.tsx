/**
 * The middle step of an import: what does each column hold? A guess is
 * filled in; the teacher sees a few finished cards and can change any column.
 */
import { useMemo, useState } from 'react';
import { MAX_CARDS } from '../../core/cardText';
import { chunkCards, FIELD_ROLES, guessMapping, mappingProblem, MAX_IMPORT_PARTS, ROLE_LABELS, tableToCards, type FieldRole, type ImportedCard, type Mapping } from '../../core/importers/table';
import type { ImportSource } from './readFile';
import { romanizable, useRomanizer, type Romanizer } from '../korean';

/** Keep each create request well under the server's 4 MB JSON limit. */
const MAX_REQUEST_BYTES = 3 * 1024 * 1024;
const encoder = new TextEncoder();
const bytesOf = (c: ImportedCard) => encoder.encode(JSON.stringify(c)).length + 1;

export interface ImportState {
  source: ImportSource;
  tableIndex: number;
  mapping: Mapping;
  /** Fill missing readings with automatic romanization (Korean decks). */
  romanize: boolean;
  /** Bring the words' audio and pictures along (Anki packages that have them). */
  media: boolean;
}

export function startImport(source: ImportSource): ImportState {
  return { source, tableIndex: 0, mapping: guessMapping(source.tables[0]), romanize: true, media: true };
}

/** Whether this import waits for the romanizer to load before it can be created. */
export const needsRomanizer = (state: ImportState | null, targetLang: string) => !!state?.romanize && romanizable(targetLang);

export interface ImportResult {
  /** Cards split into decks of at most 2,000 (and 3 MB). */
  parts: ImportedCard[][];
  total: number;
  problem: string | null;
}

/** Cards and deck parts for the current mapping. `romanizer` fills missing readings when given. */
export function useImportResult(state: ImportState | null, romanizer: Romanizer | null = null) {
  return useMemo(() => {
    if (!state) return null;
    const table = state.source.tables[state.tableIndex];
    const converted = tableToCards(table, state.mapping);
    const withAudio = converted.cards.filter((c) => c.audioFile).length;
    const withPictures = converted.cards.filter((c) => c.imageFile).length;
    if (!state.media || !state.source.anki?.media) converted.cards = converted.cards.map(({ audioFile: _a, imageFile: _i, ...c }) => c);
    const missingReadings = converted.cards.filter((c) => !c.reading).length;
    let romanized = 0;
    if (romanizer && state.romanize && missingReadings) {
      converted.cards = converted.cards.map((c) => {
        const reading = c.reading ? undefined : romanizer(c.term);
        if (!reading) return c;
        romanized++;
        return { ...c, reading };
      });
    }
    const parts = chunkCards(converted.cards, MAX_CARDS, MAX_REQUEST_BYTES, bytesOf);
    let problem = mappingProblem(state.mapping);
    if (!problem && !converted.cards.length) problem = 'No row has both a word and a meaning. Check the columns below.';
    if (!problem && parts.length > MAX_IMPORT_PARTS) problem = `This makes ${parts.length} decks, and you can create ${MAX_IMPORT_PARTS} an hour. Split the file and import the rest later.`;
    const mediaFiles = new Set(converted.cards.flatMap((c) => [c.audioFile, c.imageFile]).filter(Boolean)).size;
    return { table, converted, parts, problem, missingReadings, romanized, withAudio, withPictures, mediaFiles };
  }, [state, romanizer]);
}

const sample = (rows: string[][], col: number) => rows.find((r) => r[col]?.trim())?.[col] ?? '';

export function ImportPanel({ state, onChange, onClear, targetLang, title }: { state: ImportState; onChange: (s: ImportState) => void; onClear: () => void; targetLang: string; title: string }) {
  const canRomanize = romanizable(targetLang);
  const romanizer = useRomanizer(canRomanize && state.romanize);
  const result = useImportResult(state, romanizer)!;
  const [showSkipped, setShowSkipped] = useState(false);
  const { source } = state;
  const { table, converted, parts, problem, missingReadings, romanized, withAudio, withPictures, mediaFiles } = result;
  const setRole = (col: number, role: FieldRole) => {
    const mapping = [...state.mapping];
    // A role sits on one column: choosing it here frees the column that had it.
    if (role !== 'ignore') mapping.forEach((r, i) => r === role && i !== col && (mapping[i] = 'ignore'));
    mapping[col] = role;
    onChange({ ...state, mapping });
  };
  const fmt = (n: number) => n.toLocaleString('en');

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-medium">From {source.fileName}</p>
          {table.notes?.map((n) => (
            <p key={n} className="text-xs text-slate-500">
              {n}
            </p>
          ))}
        </div>
        <button type="button" className="btn-ghost text-sm" onClick={onClear}>
          Remove file
        </button>
      </div>

      {source.tables.length > 1 && (
        <label className="block">
          <span className="text-sm font-medium">Note type</span>
          <select
            className="input mt-1"
            value={state.tableIndex}
            onChange={(e) => {
              const i = Number(e.target.value);
              onChange({ ...state, tableIndex: i, mapping: guessMapping(source.tables[i]) });
            }}
          >
            {source.tables.map((t, i) => (
              <option key={i} value={i}>
                {t.noteType} ({fmt(t.count ?? t.rows.length)} {(t.count ?? t.rows.length) === 1 ? 'note' : 'notes'})
              </option>
            ))}
          </select>
        </label>
      )}

      <fieldset>
        <legend className="text-sm font-medium">What each column holds</legend>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {table.columns.map((name, i) => {
            const id = `import-col-${i}`;
            return (
              <div key={i} className={`rounded-lg border p-2 ${state.mapping[i] === 'ignore' ? 'border-slate-200 bg-slate-50' : 'border-slate-300 bg-white'}`}>
                <label htmlFor={id} className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="truncate font-medium">{name}</span>
                  <span className="truncate text-xs text-slate-500" lang={state.mapping[i] === 'term' ? targetLang : undefined}>
                    {sample(table.rows, i).slice(0, 40) || 'empty'}
                  </span>
                </label>
                <select id={id} className="input mt-1 py-1.5 text-sm" value={state.mapping[i]} onChange={(e) => setRole(i, e.target.value as FieldRole)}>
                  {FIELD_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABELS[r]}
                    </option>
                  ))}
                </select>
              </div>
            );
          })}
        </div>
      </fieldset>

      {withAudio + withPictures > 0 && source.anki?.media && (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={state.media} onChange={(e) => onChange({ ...state, media: e.target.checked })} />
          <span>
            Import{' '}
            {[
              withAudio > 0 && `the audio of ${fmt(withAudio)} ${withAudio === 1 ? 'word' : 'words'}`,
              withPictures > 0 && `the pictures of ${fmt(withPictures)} ${withPictures === 1 ? 'word' : 'words'}`,
            ]
              .filter(Boolean)
              .join(' and ')}
            <span className="block text-xs text-slate-500">
              {state.media ? `${fmt(mediaFiles)} ${mediaFiles === 1 ? 'file' : 'files'} will be uploaded when you create the deck. ` : ''}Learners hear the recording instead of the device voice, and
              see the picture with the meaning.
            </span>
          </span>
        </label>
      )}

      {canRomanize && missingReadings > 0 && (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={state.romanize} onChange={(e) => onChange({ ...state, romanize: e.target.checked })} />
          <span>
            Add romanization to the {fmt(missingReadings)} {missingReadings === 1 ? 'word' : 'words'} without it
            <span className="block text-xs text-slate-500">
              {state.romanize && romanized ? `Added to ${fmt(romanized)}. ` : ''}Automatic, following the official Revised Romanization; you can correct any word after the import.
            </span>
          </span>
        </label>
      )}

      {problem ? (
        <p className="text-sm text-red-700" role="alert">
          {problem}
        </p>
      ) : (
        <div>
          <p className="text-sm font-medium">Preview</p>
          <ul className="mt-1 divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
            {converted.cards.slice(0, 5).map((c, i) => (
              <li key={i} className="px-3 py-2 text-sm">
                <span className="font-semibold" lang={targetLang}>
                  {c.term}
                </span>
                {c.reading && <span className="text-slate-500"> · {c.reading}</span>}
                <span className="text-slate-700"> · {c.meaning}</span>
                {c.meaningAlt && <span className="text-slate-500"> · {c.meaningAlt}</span>}
                {c.examples[0] && (
                  <span className="block truncate text-xs text-slate-500" lang={targetLang}>
                    {c.examples[0].text}
                    {c.examples[0].translation && ` · ${c.examples[0].translation}`}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="text-sm text-slate-600" aria-live="polite">
        <b className="text-slate-900">{fmt(converted.cards.length)} words ready</b>
        {converted.skipped.length > 0 && (
          <>
            {' · '}
            <button type="button" className="underline" onClick={() => setShowSkipped((v) => !v)} aria-expanded={showSkipped}>
              {fmt(converted.skipped.length)} rows skipped
            </button>
          </>
        )}
        {converted.shortened > 0 && ` · ${fmt(converted.shortened)} shortened to fit`}
        {converted.duplicates > 0 && ` · ${fmt(converted.duplicates)} words appear more than once`}
        {showSkipped && (
          <ul className="mt-1 list-disc pl-5 text-xs">
            {converted.skipped.slice(0, 20).map((s) => (
              <li key={s.row}>
                Row {s.row}: {s.reason}
              </li>
            ))}
            {converted.skipped.length > 20 && <li>and {fmt(converted.skipped.length - 20)} more</li>}
          </ul>
        )}
        {!problem && parts.length > 1 && (
          <p className="mt-1">
            A deck holds up to {fmt(MAX_CARDS)} words, so this makes {parts.length} decks: “{title || 'Untitled'} (1 of {parts.length})” and so on.
          </p>
        )}
      </div>
    </div>
  );
}
