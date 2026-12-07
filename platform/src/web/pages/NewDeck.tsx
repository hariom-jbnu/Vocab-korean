import { useMemo, useRef, useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { parseCardText, CARD_TEXT_COLUMNS } from '../../core/cardText';
import { defaultScriptMeta } from '../../core/script';
import { guessLangFromText, partTitle, type FieldRole } from '../../core/importers/table';
import { api, LANGUAGES } from '../api';
import { useSession } from '../session';
import { ErrorNote, Spinner } from '../components/ui';
import { ACCEPT, readImportFile } from '../importer/readFile';
import { ImportPanel, needsRomanizer, startImport, useImportResult, type ImportState } from '../importer/ImportPanel';
import { RomanizeButton } from '../components/RomanizeButton';
import { romanizable, useRomanizer } from '../korean';

/** The language of one column, from its script; Latin text is taken as English. */
function columnLang(state: ImportState, role: FieldRole): string | undefined {
  const col = state.mapping.indexOf(role);
  if (col < 0) return undefined;
  const values = state.source.tables[state.tableIndex].rows.map((r) => r[col] ?? '').filter(Boolean);
  if (!values.length) return undefined;
  const lang = guessLangFromText(values) ?? (values.slice(0, 50).every((v) => /^[\p{Script=Latin}\P{L}]*$/u.test(v)) ? 'en' : undefined);
  return lang && LANGUAGES[lang] ? lang : undefined;
}

const SAMPLE: Record<string, string> = {
  ko: `물 | पानी | mul | 물 좀 주세요. | थोड़ा पानी दीजिए। | water
친구 | दोस्त | chingu | 그는 제 친구예요. | वह मेरा दोस्त है। | friend
학교 | स्कूल | hakgyo | 아이가 학교에 가요. | बच्चा स्कूल जाता है। | school
가다 | जाना | gada | 저는 학교에 가요. | मैं स्कूल जाता हूँ। | to go
먹다 | खाना | meokda | 저는 김치를 먹어요. | मैं किमची खाता हूँ। | to eat`,
  fr: `bonjour | hello | bon-ZHOOR | Bonjour, ça va ? | Hello, how are you?
merci | thank you | mehr-SEE | Merci beaucoup ! | Thank you very much!
pain | bread | PAN | Je voudrais du pain. | I would like some bread.
gare | station | GAHR | Où est la gare ? | Where is the station?
chat | cat | SHAH | Le chat dort. | The cat is sleeping.`,
};

export function NewDeckPage() {
  const { user, loading } = useSession();
  const navigate = useNavigate();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [targetLang, setTargetLang] = useState('ko');
  const [sourceLang, setSourceLang] = useState('hi');
  const [altLang, setAltLang] = useState('en');
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [imported, setImported] = useState<ImportState | null>(null);
  const [reading, setReading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const parsed = useMemo(() => parseCardText(text), [text]);
  const romanizer = useRomanizer(needsRomanizer(imported, targetLang));
  const importResult = useImportResult(imported, romanizer);
  const script = defaultScriptMeta(targetLang);

  if (loading) return <Spinner />;
  if (user?.kind !== 'member') return <Navigate to="/login?next=/studio/new" replace />;

  async function chooseFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    setReading(true);
    try {
      const state = startImport(await readImportFile(file));
      setImported(state);
      if (!title.trim() && state.source.title) setTitle(state.source.title);
      // Guess the languages from the scripts in the word and meaning columns.
      const target = columnLang(state, 'term');
      const source = columnLang(state, 'meaning');
      if (target) setTargetLang(target);
      if (source && source !== target) {
        setSourceLang(source);
        const alt = columnLang(state, 'meaningAlt');
        setAltLang(alt && alt !== source ? alt : '');
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setReading(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  }

  async function create(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const base = { description, targetLang, sourceLang, altLang: altLang || undefined };
    try {
      if (!importResult) {
        setBusy('Creating…');
        const { deck } = await api.createDeck({ ...base, title, cardText: text });
        navigate(`/studio/decks/${deck.id}?created=1`);
        return;
      }
      let { parts } = importResult;
      let mediaNote = '';
      const anki = imported?.source.anki;
      const names = (pick: (c: (typeof parts)[number][number]) => string | undefined) => new Set(parts.flat().flatMap((c) => (pick(c) ? [pick(c)!] : [])));
      const audioNames = names((c) => c.audioFile);
      const imageNames = names((c) => c.imageFile);
      if (anki?.media && audioNames.size + imageNames.size) {
        const { uploadPackageMedia } = await import('../importer/media');
        const up = await uploadPackageMedia(anki.file, anki.media, [...audioNames, ...imageNames], (done, total) => setBusy(`Uploading audio and pictures: ${done} of ${total}…`));
        const ids = up.ids;
        parts = parts.map((p) =>
          p.map(({ audioFile, imageFile, ...c }) => ({
            ...c,
            ...(audioFile && ids.has(audioFile) ? { audioMediaId: ids.get(audioFile) } : {}),
            ...(imageFile && ids.has(imageFile) ? { imageMediaId: ids.get(imageFile) } : {}),
          })),
        );
        const stored = (set: Set<string>) => [...set].filter((n) => ids.has(n)).length;
        mediaNote = `&audio=${stored(audioNames)}&pictures=${stored(imageNames)}&mediaSkipped=${up.skipped.length}`;
      }
      let first: string | undefined;
      for (let i = 0; i < parts.length; i++) {
        setBusy(parts.length > 1 ? `Creating deck ${i + 1} of ${parts.length}…` : 'Creating…');
        const { deck } = await api.createDeck({ ...base, title: partTitle(title.trim(), i, parts.length), cards: parts[i] });
        first ??= deck.id;
      }
      navigate(parts.length > 1 ? `/studio?imported=${parts.length}${mediaNote}` : `/studio/decks/${first}?created=1${mediaNote}`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const ready = imported ? !!importResult && !importResult.problem && (!needsRomanizer(imported, targetLang) || !!romanizer) : parsed.errors.length === 0;
  const parts = importResult?.parts.length ?? 1;

  const langSelect = (value: string, set: (v: string) => void, allowNone = false) => (
    <select className="input" value={value} onChange={(e) => set(e.target.value)}>
      {allowNone && <option value="">None</option>}
      {Object.entries(LANGUAGES).map(([code, name]) => (
        <option key={code} value={code}>
          {name} ({code})
        </option>
      ))}
    </select>
  );

  return (
    <form onSubmit={create} className="space-y-5">
      <h1 className="text-2xl font-bold">New deck</h1>
      <div className="card space-y-4">
        <label className="block">
          <span className="text-sm font-medium">Title</span>
          <input className="input mt-1" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Episode 12: food words" required />
        </label>
        <label className="block">
          <span className="text-sm font-medium">Description (optional)</span>
          <input className="input mt-1" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Words from today's video" />
        </label>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="block">
            <span className="text-sm font-medium">Language to learn</span>
            {langSelect(targetLang, setTargetLang)}
          </label>
          <label className="block">
            <span className="text-sm font-medium">Meanings in</span>
            {langSelect(sourceLang, setSourceLang)}
          </label>
          <label className="block">
            <span className="text-sm font-medium">Second meaning (optional)</span>
            {langSelect(altLang, setAltLang, true)}
          </label>
        </div>
        <p className="text-xs text-slate-500">
          Script: {script.script}, reading aid called “{script.readingLabel}”. You can change this later in the deck settings.
        </p>
      </div>

      <div className="card space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="font-semibold">Words</h2>
            {!imported && (
              <p className="text-sm text-slate-600">
                One word per line: <code className="rounded bg-slate-100 px-1 text-xs">{CARD_TEXT_COLUMNS.join(' | ')}</code>. Only the first two are needed. Pasting from a spreadsheet (tabs) works
                too.
              </p>
            )}
          </div>
          {!imported && (
            <div className="flex flex-wrap gap-2">
              <input
                ref={fileInput}
                type="file"
                accept={ACCEPT}
                className="sr-only"
                id="import-file"
                aria-label="Import a word list file"
                tabIndex={-1}
                onChange={(e) => chooseFile(e.target.files?.[0])}
              />
              <button type="button" className="btn-ghost text-sm" onClick={() => fileInput.current?.click()} disabled={reading}>
                {reading ? 'Reading file…' : 'Import a file'}
              </button>
              <button type="button" className="btn-ghost text-sm" onClick={() => setText(SAMPLE[targetLang] ?? SAMPLE.fr)}>
                Fill a sample
              </button>
            </div>
          )}
        </div>
        {imported ? (
          <ImportPanel state={imported} onChange={setImported} onClear={() => setImported(null)} targetLang={targetLang} title={title} />
        ) : (
          <>
            <textarea
              className="input font-mono text-sm"
              rows={10}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={'물 | पानी | mul | 물 좀 주세요. | थोड़ा पानी दीजिए। | water'}
              lang={targetLang}
              aria-label="Words, one per line"
            />
            {romanizable(targetLang) && <RomanizeButton text={text} onChange={setText} />}
            <p className="text-sm text-slate-600">
              {parsed.cards.length} words ready
              {parsed.errors.length > 0 && (
                <span className="text-red-700">
                  {' '}
                  · line {parsed.errors[0].line}: {parsed.errors[0].message}
                </span>
              )}
            </p>
            <p className="text-xs text-slate-500">Have a list already? Import a CSV or TSV file from a spreadsheet, or an Anki deck (.apkg).</p>
          </>
        )}
      </div>
      <ErrorNote error={error} />
      <button className="btn-primary w-full text-lg" disabled={!!busy || reading || !title.trim() || !ready}>
        {busy ?? (parts > 1 ? `Create ${parts} decks and get codes` : 'Create deck and get a code')}
      </button>
    </form>
  );
}
