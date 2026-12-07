import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { addDays, MEMORY_STAGES, STAGE_LIMITS, type MemoryStage } from '../../core/stats';
import type { SkillMode } from '../../core/types';
import { api, type DashboardData, type DashboardDeck, type PausedWord } from '../api';
import { ErrorNote, Spinner } from '../components/ui';
import { MODE_INFO } from './Deck';

/** "My learning": what is due, the streak and goal, and how memory is growing, across every deck. */
export function DashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [paused, setPaused] = useState<PausedWord[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  const load = () =>
    Promise.all([api.dashboard(), api.pausedWords().catch(() => ({ words: [] as PausedWord[] }))]).then(
      ([d, p]) => {
        setData(d);
        setPaused(p.words);
      },
      (e: Error) => setError(e.message),
    );
  useEffect(() => {
    void load();
  }, []);

  /** Pause or resume a word, then refresh due counts and both lists. */
  async function toggle(cardId: string, action: () => Promise<unknown>) {
    setBusy(cardId);
    try {
      await action();
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  if (error) return <ErrorNote error={error} />;
  if (!data) return <Spinner />;
  if (data.totals.words === 0) return <EmptyDashboard />;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-bold">My learning</h1>
        <p className="text-sm text-slate-500">{formatDay(data.today, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
      </header>

      <section aria-label="Today" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile label="Reviews due now" value={data.totals.dueNow} hint={`${data.totals.dueToday} by the end of today, all skills`} hero />
        <StatTile label="Day streak" value={data.streak.current} hint={data.streak.todayCounts ? `Best: ${data.streak.best} days` : 'Practice today to keep it going'} />
        <GoalTile goal={data.goal} onSaved={load} />
        <StatTile label="Words studied" value={data.totals.words} hint={`${data.stages.mature + data.stages.mastered} in long-term memory`} />
      </section>

      <section aria-labelledby="decks-h" className="card p-0">
        <h2 id="decks-h" className="px-5 pt-5 text-lg font-semibold">
          Your decks
        </h2>
        <ul className="mt-3 divide-y divide-slate-100">
          {data.decks.map((d) => (
            <DeckRow key={d.deckId} deck={d} />
          ))}
        </ul>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-labelledby="forecast-h" className="card">
          <h2 id="forecast-h" className="text-lg font-semibold">
            Reviews coming up
          </h2>
          <p className="text-sm text-slate-500">Words due each day for the next two weeks. Overdue words count for today.</p>
          <Forecast forecast={data.forecast} today={data.today} />
        </section>
        <section aria-labelledby="stages-h" className="card">
          <h2 id="stages-h" className="text-lg font-semibold">
            Memory strength
          </h2>
          <p className="text-sm text-slate-500">How long each word would stay without a review (its strongest skill).</p>
          <Stages stages={data.stages} />
        </section>
      </div>

      <section aria-labelledby="activity-h" className="card">
        <h2 id="activity-h" className="text-lg font-semibold">
          Activity
        </h2>
        <p className="text-sm text-slate-500">Answers per day over the last six months.</p>
        <Heatmap activity={data.activity} today={data.today} />
      </section>

      {data.trouble.length > 0 && (
        <section aria-labelledby="trouble-h" className="card">
          <h2 id="trouble-h" className="text-lg font-semibold">
            Words that keep slipping
          </h2>
          <p className="text-sm text-slate-500">
            Missed in half their answers lately, or forgotten many times after being learned. Try saying them in a sentence of your own, or pause one until the words around it settle.
          </p>
          <ul className="mt-3 divide-y divide-slate-100">
            {data.trouble.map((t) => (
              <li key={t.cardId} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <b className="text-lg">{t.term}</b>
                <span className="text-slate-600">{t.meaning}</span>
                <span className="ml-auto text-sm text-slate-500 tabular-nums">
                  {t.misses} of {t.answers} missed
                  {t.leech && <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-900">leech</span>}
                </span>
                <Link to={`/p/${t.deckCode}`} className="tap font-mono text-sm text-brand underline">
                  {t.deckCode}
                </Link>
                <button
                  className="tap text-sm underline"
                  disabled={busy === t.cardId}
                  onClick={() => toggle(t.cardId, () => api.pauseWord({ deckId: t.deckId, cardId: t.cardId, reason: t.leech ? 'leech' : 'manual' }))}
                >
                  Pause
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {paused.length > 0 && (
        <section aria-labelledby="paused-h" className="card">
          <h2 id="paused-h" className="text-lg font-semibold">
            Paused words
          </h2>
          <p className="text-sm text-slate-500">These stay out of practice and of your due counts. Bring one back when you are ready.</p>
          <ul className="mt-3 divide-y divide-slate-100">
            {paused.map((w) => (
              <li key={w.cardId} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <b className="text-lg">{w.term}</b>
                <span className="text-slate-600">{w.meaning}</span>
                <span className="ml-auto text-sm text-slate-500">
                  {w.reason === 'leech' ? 'kept slipping' : 'paused'} · {new Date(w.pausedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
                </span>
                <Link to={`/p/${w.deckCode}`} className="tap font-mono text-sm text-brand underline" title={w.deckTitle}>
                  {w.deckCode}
                </Link>
                <button className="text-sm font-medium underline" disabled={busy === w.cardId} onClick={() => toggle(w.cardId, () => api.resumeWord(w.cardId))}>
                  Bring back
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="text-center text-sm text-slate-500">
        <Link to="/account" className="underline">
          Download or delete your data
        </Link>
      </p>
    </div>
  );
}

function EmptyDashboard() {
  return (
    <div className="card mx-auto max-w-xl space-y-3 text-center">
      <h1 className="text-2xl font-bold">My learning</h1>
      <p className="text-slate-600">Nothing studied yet. Your reviews, streak and progress across every deck show up here after your first practice.</p>
      <div className="flex flex-wrap justify-center gap-2">
        <Link to="/p/KR2K/vocab" className="btn-primary">
          Start Korean 2000
        </Link>
        <Link to="/" className="btn-ghost">
          Enter a deck code
        </Link>
      </div>
    </div>
  );
}

function StatTile({ label, value, hint, hero }: { label: string; value: number; hint: string; hero?: boolean }) {
  return (
    <div className="card">
      <div className="text-sm text-slate-500">{label}</div>
      <div className={`font-bold tabular-nums ${hero ? 'text-5xl text-brand' : 'text-3xl'}`}>{value.toLocaleString()}</div>
      <div className="mt-1 text-sm text-slate-500">{hint}</div>
    </div>
  );
}

function GoalTile({ goal, onSaved }: { goal: DashboardData['goal']; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(String(goal.dailyGoal));
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const pct = Math.min(100, Math.round((goal.doneToday / Math.max(1, goal.dailyGoal)) * 100));

  async function save(e: FormEvent) {
    e.preventDefault();
    const n = Number(value);
    if (!Number.isInteger(n) || n < 5 || n > 1000) return setError('Pick a whole number from 5 to 1,000.');
    try {
      await api.updateSettings({ dailyGoal: n });
      setEditing(false);
      setError(null);
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div className="card">
      <div className="flex items-baseline justify-between">
        <span className="text-sm text-slate-500">Today’s goal</span>
        {!editing && (
          <button className="tap text-sm text-brand underline" onClick={() => setEditing(true)}>
            Change
          </button>
        )}
      </div>
      <div className="text-3xl font-bold tabular-nums">
        {goal.doneToday}
        <span className="text-lg font-normal text-slate-500"> / {goal.dailyGoal}</span>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200" role="meter" aria-label="Answers today" aria-valuemin={0} aria-valuemax={goal.dailyGoal} aria-valuenow={goal.doneToday}>
        <div className="h-full rounded-full bg-brand" style={{ width: `${pct}%` }} />
      </div>
      {editing ? (
        <form onSubmit={save} className="mt-2 flex items-center gap-2">
          <label htmlFor={id} className="text-sm text-slate-600">
            Answers a day
          </label>
          <input id={id} className="input w-20 py-1" inputMode="numeric" value={value} onChange={(e) => setValue(e.target.value)} autoFocus />
          <button className="btn-primary px-3 py-1">Save goal</button>
        </form>
      ) : (
        <div className="mt-1 text-sm text-slate-500">{goal.doneToday >= goal.dailyGoal ? 'Goal reached. Nice work.' : `${goal.dailyGoal - goal.doneToday} answers to go`}</div>
      )}
      <ErrorNote error={error} />
    </div>
  );
}

function DeckRow({ deck }: { deck: DashboardDeck }) {
  const skills = (Object.entries(deck.bySkill) as [SkillMode, { studied: number; dueNow: number }][]).sort((a, b) => b[1].dueNow - a[1].dueNow);
  return (
    <li className="flex flex-wrap items-center gap-3 px-5 py-3">
      <Link to={`/p/${deck.code}`} className="rounded-lg bg-slate-900 px-2 py-1 font-mono text-sm font-bold tracking-widest text-white">
        {deck.code}
      </Link>
      <div className="min-w-0 flex-1">
        <Link to={`/p/${deck.code}`} className="block truncate font-semibold hover:underline">
          {deck.title}
        </Link>
        <div className="flex flex-wrap gap-x-3 text-sm text-slate-500">
          {skills.map(([skill, s]) => (
            <span key={skill}>
              {MODE_INFO[skill].icon} {MODE_INFO[skill].title}: {s.dueNow > 0 ? <b className="text-slate-800">{s.dueNow} due</b> : `${s.studied} studied`}
            </span>
          ))}
        </div>
      </div>
      {deck.dueNow > 0 ? (
        <Link to={`/p/${deck.code}/${deck.nextSkill}`} className="btn-primary px-3 py-1.5 text-sm">
          Review {deck.bySkill[deck.nextSkill]?.dueNow ?? deck.dueNow}
        </Link>
      ) : (
        <Link to={`/p/${deck.code}`} className="btn-ghost px-3 py-1.5 text-sm">
          Learn more
        </Link>
      )}
    </li>
  );
}

/* ---------------- Charts ---------------- */

const formatDay = (key: string, opts: Intl.DateTimeFormatOptions) => new Date(`${key}T12:00:00Z`).toLocaleDateString(undefined, { timeZone: 'UTC', ...opts });

/** 14-day review forecast: one series, so one hue and no legend; hover or focus a bar for its value. */
function Forecast({ forecast, today }: { forecast: DashboardData['forecast']; today: string }) {
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(1, ...forecast.map((f) => f.count));
  const label = (f: { day: string; count: number }) =>
    `${f.day === today ? 'Today' : formatDay(f.day, { weekday: 'short', day: 'numeric', month: 'short' })}: ${f.count} ${f.count === 1 ? 'review' : 'reviews'}`;
  return (
    <div className="mt-4">
      <div className="flex justify-end text-xs text-slate-500 tabular-nums" aria-hidden>
        {max}
      </div>
      <div className="relative flex h-40 items-end gap-[2px] border-b border-slate-300" onMouseLeave={() => setActive(null)}>
        <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 border-t border-dashed border-slate-200" />
        {forecast.map((f, i) => (
          <div
            key={f.day}
            role="img"
            tabIndex={0}
            aria-label={label(f)}
            className="group relative flex h-full flex-1 items-end outline-none"
            onMouseEnter={() => setActive(i)}
            onFocus={() => setActive(i)}
            onBlur={() => setActive(null)}
          >
            <div
              className={`w-full rounded-t-[4px] ${f.count ? 'bg-brand' : ''} ${active === i ? 'brightness-125' : ''} group-focus-visible:ring-2 group-focus-visible:ring-brand/40`}
              style={{ height: `${(f.count / max) * 100}%`, minHeight: f.count ? 2 : 0 }}
            />
            {active === i && (
              <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 -translate-x-1/2 rounded-lg bg-slate-900 px-2 py-1 text-xs whitespace-nowrap text-white shadow">
                {label(f)}
              </div>
            )}
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-[2px] text-center text-[11px] text-slate-500">
        {forecast.map((f) => (
          <span key={f.day} className="flex-1">
            {f.day === today ? 'Today' : formatDay(f.day, { weekday: 'narrow' })}
          </span>
        ))}
      </div>
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer text-slate-500">Show as a table</summary>
        <table className="mt-2 w-full text-left">
          <thead>
            <tr className="text-slate-500">
              <th className="py-1 font-normal">Day</th>
              <th className="py-1 text-right font-normal">Reviews</th>
            </tr>
          </thead>
          <tbody>
            {forecast.map((f) => (
              <tr key={f.day} className="border-t border-slate-100">
                <td className="py-1">{f.day === today ? 'Today' : formatDay(f.day, { weekday: 'short', day: 'numeric', month: 'short' })}</td>
                <td className="py-1 text-right tabular-nums">{f.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

/** One ordinal teal ramp, light to dark as memory grows (validated: monotone, light end 2.5:1 on white). */
const STAGE_INFO: Record<MemoryStage, { label: string; hint: string; color: string }> = {
  learning: { label: 'Learning', hint: 'under a day', color: '#14b8a6' },
  young: { label: 'Young', hint: `${STAGE_LIMITS.young} to ${STAGE_LIMITS.mature} days`, color: '#0d9488' },
  mature: { label: 'Mature', hint: `${STAGE_LIMITS.mature} days to 6 months`, color: '#0f766e' },
  mastered: { label: 'Mastered', hint: 'half a year or more', color: '#134e4a' },
};

/** A meter list: name, bar and count per stage, bars on one baseline. */
function Stages({ stages }: { stages: DashboardData['stages'] }) {
  const total = Math.max(
    1,
    MEMORY_STAGES.reduce((n, s) => n + stages[s], 0),
  );
  return (
    <ul className="mt-4 space-y-3">
      {MEMORY_STAGES.map((s) => (
        <li key={s} className="grid grid-cols-[7rem_1fr_3.5rem] items-center gap-3">
          <span>
            <span className="block text-sm font-medium">{STAGE_INFO[s].label}</span>
            <span className="block text-xs text-slate-500">{STAGE_INFO[s].hint}</span>
          </span>
          <span
            className="h-3 overflow-hidden rounded-full bg-slate-100"
            role="meter"
            aria-label={`${STAGE_INFO[s].label}: ${stages[s]} words`}
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={stages[s]}
          >
            <span className="block h-full rounded-full" style={{ width: `${(stages[s] / total) * 100}%`, background: STAGE_INFO[s].color, minWidth: stages[s] ? 4 : 0 }} />
          </span>
          <span className="text-right text-sm tabular-nums">{stages[s]}</span>
        </li>
      ))}
    </ul>
  );
}

/** Sequential teal, one hue, light (few) to dark (many); empty days recede to the surface. */
const HEAT = ['#f1f5f9', '#ccfbf1', '#5eead4', '#14b8a6', '#0f766e', '#134e4a'];

function Heatmap({ activity, today }: { activity: DashboardData['activity']; today: string }) {
  const [active, setActive] = useState<string | null>(null);
  const byDay = new Map(activity.map((a) => [a.day, a]));
  const max = Math.max(1, ...activity.map((a) => a.answers));
  const weeks = 26;
  // Columns are weeks ending with the current one; rows are Monday to Sunday.
  const todayDow = (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7;
  const start = addDays(today, -(weeks - 1) * 7 - todayDow);
  const level = (n: number) => (n === 0 ? 0 : Math.min(5, 1 + Math.floor((n / max) * 4.999)));
  const activeInfo = active ? byDay.get(active) : undefined;
  // On narrow screens the grid scrolls; start at the newest weeks.
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (scroller.current) scroller.current.scrollLeft = scroller.current.scrollWidth;
  }, []);

  return (
    <div className="mt-4">
      <div ref={scroller} className="overflow-x-auto pb-1">
        <div className="inline-grid grid-flow-col grid-rows-7 gap-[2px]" onMouseLeave={() => setActive(null)}>
          {Array.from({ length: weeks * 7 }, (_, i) => {
            const day = addDays(start, i);
            if (day > today) return <span key={day} className="h-3 w-3" />;
            const a = byDay.get(day);
            const n = a?.answers ?? 0;
            const text = `${formatDay(day, { weekday: 'short', day: 'numeric', month: 'short' })}: ${n} ${n === 1 ? 'answer' : 'answers'}${a ? `, ${Math.round((a.right / Math.max(1, a.answers)) * 100)}% right` : ''}`;
            return (
              <span
                key={day}
                role="img"
                aria-label={text}
                title={text}
                onMouseEnter={() => setActive(day)}
                className={`h-3 w-3 rounded-[3px] ${active === day ? 'ring-2 ring-slate-900/40' : ''}`}
                style={{ background: HEAT[level(n)] }}
              />
            );
          })}
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
        <span aria-live="polite">
          {active
            ? `${formatDay(active, { weekday: 'short', day: 'numeric', month: 'short' })}: ${activeInfo?.answers ?? 0} answers`
            : `${activity.reduce((n, a) => n + a.answers, 0).toLocaleString()} answers in total`}
        </span>
        <span className="flex items-center gap-1">
          Less
          {HEAT.map((c) => (
            <span key={c} className="h-3 w-3 rounded-[3px]" style={{ background: c }} />
          ))}
          More
        </span>
      </div>
    </div>
  );
}
