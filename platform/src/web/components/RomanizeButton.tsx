import { useMemo, useState } from 'react';
import { fillMissingReadings, parseCardText } from '../../core/cardText';
import { loadRomanizer } from '../korean';

const HANGUL = /[가-힣]/;

/** "12 words have no romanization. Add it" under a Korean deck's word list. */
export function RomanizeButton({ text, onChange }: { text: string; onChange: (text: string) => void }) {
  const [done, setDone] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const missing = useMemo(() => parseCardText(text).cards.filter((c) => !c.reading && HANGUL.test(c.term)).length, [text]);

  if (done !== null && !missing)
    return (
      <p className="text-sm text-slate-600" role="status">
        Added romanization to {done} {done === 1 ? 'word' : 'words'}. It follows the official Revised Romanization; check names and loanwords.
      </p>
    );
  if (!missing) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
      <span>
        {missing} {missing === 1 ? 'word has' : 'words have'} no romanization.
      </span>
      <button
        type="button"
        className="btn-ghost text-sm"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            const r = fillMissingReadings(text, await loadRomanizer());
            onChange(r.text);
            setDone(r.filled);
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? 'Adding…' : 'Add it automatically'}
      </button>
    </div>
  );
}
