'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import SaveBlocked from '@/components/SaveBlocked';
import { nextTarget } from '@/lib/gym/next.mts';
import { dayAfter, type DayKey } from '@/lib/gym/rotation.mts';
import {
  counts, doneIn, fromSaved, isDone, lifts as liftsOf, low, merge, nextStep, num, numberOf, posOf, restAfter, setsOf, setsText, stepIn, weightNow,
  type DayState, type Mark, type Row, type Step,
} from '@/lib/gym/session.mts';
import type { Lift, PlanDay, PlanLift, SavedSet } from '@/lib/gym/types';
import { down, platesText, up, warmupText, type Gear } from '@/lib/gym/weights.mts';
import { ringIn, stopRing, useWakeLock } from './clock-kit';
import { AddSheet, HowSheet, SwapSheet } from './Sheets';
import { useSaves, type Refused } from './use-saves';

/* THE WORKOUT, ONE SCREEN. Rebuilt 2026-12-24 on his words: "the app requires so much thinking and scrolling and
 * swapping". What it holds to:
 *
 *   One tap is a set. The weight and the reps are already there; the bar at the bottom fixes what was different.
 *   The bar at the bottom always says what comes next, or how much rest is left.
 *   One stop is open: the one he is at. It never closes with sets left in it.
 *   Another lift is one tap: the backup chosen in advance. Searching is for anything else.
 *   Nothing is asked twice, and nothing is on the screen that he does not use in the gym. */

export interface Props {
  days: Record<DayKey, PlanDay>;
  others: Lift[];
  gear: Gear;
  /** The date every set is written under. */
  date: string;
  dateText: string;
  /** Today's workout, or the next one. */
  dayKey: DayKey;
  /** The one that comes after the last one that counted, whatever he does today. */
  due: DayKey;
  saved: SavedSet[];
  /** He pressed Finish on it already. */
  ended: boolean;
  /** "Week 3 of 12", or that it has not started. */
  weekText: string;
  /** Under this many sets the same workout comes again. */
  countsFrom: number;
  /** One line about the last workout, when somebody wrote one. */
  review: string | null;
}

interface Ui {
  /** Place in the plan -> the lift he is doing there instead. */
  swap: Record<string, string>;
  skip: Record<string, boolean>;
  /** Lifts he added, in order. */
  extra: string[];
  /** A weight he set for the next sets, by lift. */
  weight: Record<string, number | null>;
  /** Extra rounds he asked for, by place. */
  more: Record<string, number>;
  /** Names of lifts that are in no list, by id. */
  own: Record<string, string>;
  rest: { until: number; total: number } | null;
  /** When this phone first wrote on a set, by its key; 0 for one it already saw saved. The server uses it to refuse a set
   *  over numbers this page never showed him (another tab, another phone). */
  first: Record<string, number>;
  day?: DayKey;
}
const EMPTY_UI: Ui = { swap: {}, skip: {}, extra: [], weight: {}, more: {}, own: {}, rest: null, first: {} };
const NOTHING: DayState = { rows: {}, extras: {} };
/** One set on the screen: which place, which number. `extra` when it is a lift he added. */
interface Sel { place: string; idx: number | null; extra: boolean }

const uiKey = (d: string) => `gym:ui2:${d}`;
const logKey = (d: string) => `gym:log2:${d}`;
const saidKey = (d: string) => `gym:said2:${d}`;
const DRAFT = 'gym:note2:';
function readJson<T>(key: string): T | null { try { return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null; } catch { return null; } }
function writeJson(key: string, v: unknown) { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* a private window: this page still has it */ } }
/** Older days' copies go once their date is not today's. */
function sweep(date: string) {
  try {
    for (const k of Object.keys(localStorage)) if (/^gym:(ui2|log2|said2):/.test(k) && !k.endsWith(date)) localStorage.removeItem(k);
  } catch { /* nothing kept */ }
}
const clock = (ms: number) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const nowMs = () => Date.now();
const noteId = (date: string) => `note:${date}:${nowMs()}:${Math.random().toString(36).slice(2, 8)}`;
const never = () => () => {};

export default function GymApp(p: Props) {
  /* The phone's own copy is read after the first paint, so the server and the phone draw the same first frame. */
  const ready = useSyncExternalStore(never, () => true, () => false);
  return <Workout key={ready ? 'phone' : 'server'} {...p} ready={ready} />;
}

function Workout({ days, others, gear, date, dateText, dayKey: suggested, due, saved, ended: endedAtLoad, weekText, countsFrom, review, ready }: Props & { ready: boolean }) {
  const [ui, setUiState] = useState<Ui>(() => ({ ...EMPTY_UI, ...(ready ? readJson<Ui>(uiKey(date)) ?? {} : {}) }));
  const setUi = useCallback((f: (u: Ui) => Ui) => setUiState((u) => { const n = f(u); writeJson(uiKey(date), n); return n; }), [date]);

  const anySaved = saved.some((s) => s.done || (s.r ?? 0) > 0);
  const key: DayKey = anySaved ? suggested : ui.day && days[ui.day] ? ui.day : suggested;
  const day = days[key];

  const [state, setState] = useState<DayState>(() => {
    const server = fromSaved(day, saved);
    return ready ? merge(server, readJson<DayState>(logKey(date)) ?? NOTHING) : server;
  });
  const [open, setOpen] = useState(() => {
    const i = day.blocks.findIndex((_, n) => stepIn(day, n, state.rows, ui.skip));
    return i < 0 ? 0 : i;
  });
  const [sel, setSel] = useState<Sel | null>(null);
  const [sheet, setSheet] = useState<{ kind: 'how' | 'swap'; place: string } | { kind: 'add' } | null>(null);
  const [finished, setFinished] = useState(endedAtLoad);
  const [review2, setLookBack] = useState(false);
  const [asking, setAsking] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  /* Yesterday's page: today's is being asked for, or there is no signal to open it. No set can be tapped in either. */
  const [stale, setStale] = useState<false | 'asking' | 'offline'>(false);
  const [now, setNow] = useState(() => (ready ? nowMs() : 0));
  const [draft, setDraft] = useState(() => (ready ? readJson<string>(DRAFT + date) ?? '' : ''));
  /* Notes of today, saved or on their way. */
  const [said, setSaid] = useState<{ id: string; text: string }[]>(() => (ready ? readJson<{ id: string; text: string }[]>(saidKey(date)) ?? [] : []));

  useEffect(() => { if (ready) sweep(date); }, [ready, date]);

  const mark = useCallback((place: string, idx: number, m: Mark, extra: boolean) => {
    setState((now) => {
      /* What another tab of this phone wrote since is kept. */
      const s = merge(now, readJson<DayState>(logKey(date)) ?? NOTHING);
      const side = extra ? 'extras' : 'rows';
      const row: Row = [...(s[side][place] ?? [])];
      while (row.length < idx) row.push(null);
      row[idx - 1] = m;
      const n = { ...s, [side]: { ...s[side], [place]: row } };
      writeJson(logKey(date), n);
      return n;
    });
  }, [date]);

  /* What the server would not take goes back to what it holds, and he is told. */
  const onRefused = useCallback((r: Refused) => {
    const b = r.body as { date?: string; exerciseId?: string; exerciseName?: string; setIdx?: number; swappedFrom?: string | null };
    /* One left over from another day says nothing about today. */
    if (r.key.startsWith('finish:') && b.date !== date) return;
    if (r.key.startsWith('finish:')) { setFinished(false); setNotice('There is no set saved for today yet, so there is nothing to finish.'); return; }
    if (r.key.startsWith('note:')) {
      const text = String((r.body as { body?: unknown }).body ?? '');
      setSaid((s) => s.filter((x) => x.id !== r.key));
      if (b.date === date) setDraft((d) => d || text);
      setNotice('The note was not saved. It is back in the box.');
      return;
    }
    if (b.date !== date || !b.exerciseId || !b.setIdx) return;
    const inPlan = liftsOf(day).some((l) => l.id === (b.swappedFrom ?? b.exerciseId));
    const h = r.held;
    mark(b.swappedFrom && inPlan ? b.swappedFrom : b.exerciseId, posOf(b.setIdx),
      { ex: b.exerciseId, name: b.exerciseName ?? b.exerciseId, w: h?.weight ?? null, r: h?.reps ?? null, done: !!h && ((h.reps ?? 0) > 0 || !!h.done), at: nowMs(), n: b.setIdx }, !inPlan);
    setUi((u) => ({ ...u, first: { ...u.first, [r.key]: 0 } }));
    setNotice(r.status === 400 ? 'That number is not possible for a set, so it was not saved. Try again.'
      : `${b.exerciseName ?? 'That set'}, set ${posOf(b.setIdx)}, already had ${h?.reps ? setsText([{ w: h.weight, r: h.reps }]) : 'something'} saved from another screen, so that stayed. Tap the set to change it.`);
  }, [date, day, mark, setUi]);
  /* Sets of an earlier day just went out: which workout comes today may be another one now. Never once he has started. */
  const onOld = useCallback(() => {
    if (![...Object.values(state.rows), ...Object.values(state.extras)].flat().some(isDone)) window.location.reload();
  }, [state]);
  const { save, retry, finish: saveFinish, drop, error, waiting, owed, onPhone } = useSaves({ onRefused, onOld, date, on: ready });

  /* ---- a note ---- */
  const typeNote = (t: string) => { setDraft(t); writeJson(DRAFT + date, t); };
  async function sendNote() {
    const text = draft.trim();
    if (!text) return;
    const id = noteId(date);
    typeNote('');
    setSaid((s) => [...s, { id, text }]);
    await save(id, '/gym/api/note', { date, day: key, dayTitle: day.title, body: text });
  }
  useEffect(() => { if (said.length) writeJson(saidKey(date), said); }, [said, date]);
  /* Typed on another day and never sent: it goes out under that day, so nothing he wrote stays behind on the phone. */
  useEffect(() => {
    if (!ready) return;
    try {
      for (const k of Object.keys(localStorage)) {
        if (!k.startsWith(DRAFT) || k === DRAFT + date) continue;
        const d = k.slice(DRAFT.length), text = readJson<string>(k)?.trim();
        localStorage.removeItem(k);
        if (text && d < date) void save(`note:${d}:draft`, '/gym/api/note', { date: d, body: text });
      }
    } catch { /* a private window keeps none */ }
  }, [ready, date, save]);

  /* Every lift by id: the plan's, the backups, and the rest of the gym. */
  const byId = useMemo(() => {
    const m = new Map<string, Lift>(others.map((l) => [l.id, l]));
    for (const d of [...Object.values(days).filter((x) => x.key !== key), day]) for (const l of liftsOf(d)) { m.set(l.backup.id, l.backup); }
    for (const d of [...Object.values(days).filter((x) => x.key !== key), day]) for (const l of liftsOf(d)) m.set(l.id, l);
    return m;
  }, [others, days, day, key]);
  const everyLift = useMemo(() => [...byId.values()], [byId]);
  const own = useCallback((id: string, name: string): Lift => byId.get(id) ?? {
    id, name, kind: 'pin', unit: 'kg', how: '', reps: [8, 12], target: { w: null, r: 10, why: '', move: 'start' }, turns: [], known: [],
  }, [byId]);

  /** The lift on a place right now: what he swapped to, else what he last did there, else the plan's. */
  const liftAt = (l: PlanLift): Lift => {
    const last = doneIn(state.rows[l.id]).sort((a, b) => b.at - a.at)[0];
    const id = ui.swap[l.id] ?? last?.ex ?? l.id;
    if (id === l.id) return l;
    if (id === l.backup.id) return l.backup;
    return own(id, ui.own[id] ?? last?.name ?? id);
  };
  const extraIds = [...new Set([...ui.extra, ...Object.keys(state.extras).filter((id) => doneIn(state.extras[id]).length)])];
  const extraLift = (id: string): Lift => own(id, ui.own[id] ?? doneIn(state.extras[id])[0]?.name ?? id);
  const inUse = new Set([...liftsOf(day).flatMap((l) => [l.id, liftAt(l).id]), ...extraIds]);

  const n = counts(day, state);
  const step = nextStep(day, state.rows, ui.skip, open);
  const started = n.done + n.extra > 0;
  const shown = finished && !review2;
  useWakeLock(started && !shown);

  /* ---- the clock ---- */
  const rest = ui.rest;
  useEffect(() => {
    if (!rest) return;
    const iv = setInterval(() => setNow(nowMs()), 500);
    return () => clearInterval(iv);
  }, [rest]);
  const left = rest ? rest.until - (now || rest.until - rest.total) : 0;
  const resting = !!rest && left > 0;

  /* ---- a set ---- */
  function post(place: string, idx: number, l: Lift, w: number | null, r: number | null, done: boolean, extra: boolean) {
    const at = nowMs(), n = numberOf(state, place, extra, idx, l.id), k = `set:${date}:${l.id}:${n}`;
    const cur = (extra ? state.extras : state.rows)[place]?.[idx - 1];
    const first = ui.first[k] ?? (isDone(cur) && cur.ex === l.id ? 0 : at);
    if (ui.first[k] == null) setUi((u) => ({ ...u, first: { ...u.first, [k]: first } }));
    mark(place, idx, { ex: l.id, name: l.name, w, r, done, at, n }, extra);
    void save(k, '/gym/api/set', {
      date, day: key, dayTitle: day.title, exerciseId: l.id, exerciseName: l.name, setIdx: n, weight: w, reps: r, done,
      swappedFrom: !extra && place !== l.id ? place : null, suggW: l.target.w, suggR: l.target.r,
      ...(first ? { ifEmptyAt: new Date(first).toISOString() } : {}),
    });
  }

  function tap(place: string, idx: number, l: Lift, row: Row | undefined, extra: boolean, at: Step | null) {
    setNotice(null);
    setAsking(false);
    if (isDone(row?.[idx - 1])) { setSel({ place, idx, extra }); return; }
    const w = weightNow(l, row, ui.weight[l.id]);
    post(place, idx, l, w, l.target.r, true, extra);
    setSel({ place, idx, extra });
    /* A Finish still on this phone is taken back, also after the page was opened again and no longer knows of it. */
    drop(`finish:${date}:${key}`);
    if (finished) { setFinished(false); setLookBack(false); }
    if (extra || !at) { startRest(extra ? 90 : 0); return; }
    /* What comes after this one, with it already counted. */
    const rows = { ...state.rows, [place]: Object.assign([...(row ?? [])], { [idx - 1]: { ex: l.id, name: l.name, w, r: l.target.r, done: true, at: 0 } }) };
    const next = nextStep(day, rows, ui.skip, at.block);
    startRest(restAfter(at, next, day.blocks[at.block]!.rest));
    if (next) { if (next.block !== at.block) setOpen(next.block); reveal(next); }
  }
  /** The next set in sight above the bar. The screen stays still when it already is. */
  function reveal(s: Step) {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const r = document.querySelector(`[data-set="${day.blocks[s.block]!.lifts[s.lift]!.id}:${s.set}"]`)?.getBoundingClientRect();
      const top = document.querySelector('.gym-bar')?.getBoundingClientRect().top ?? window.innerHeight;
      if (!r || r.top < 0 || r.bottom > top) document.getElementById(`stop-${s.block}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }));
  }
  /** The button in the bar: the next set, done as written. A second tap within a second is a slip of the thumb. */
  const lastDone = useRef(0);
  function doNext() {
    if (!step || nowMs() - lastDone.current < 900) return;
    lastDone.current = nowMs();
    const place = day.blocks[step.block]!.lifts[step.lift]!;
    if (open !== step.block) setOpen(step.block);
    tap(place.id, step.set, liftAt(place), state.rows[place.id], false, step);
  }
  function startRest(seconds: number) {
    const at = nowMs();
    if (seconds > 0) { ringIn(seconds); setNow(at); } else stopRing();
    setUi((u) => ({ ...u, rest: seconds > 0 ? { until: at + seconds * 1000, total: seconds * 1000 } : null }));
  }

  /* ---- the bar at the bottom ---- */
  const selRow = sel ? (sel.extra ? state.extras : state.rows)[sel.place] : undefined;
  const selMark = sel?.idx != null ? selRow?.[sel.idx - 1] ?? null : null;
  const selPlan = sel && !sel.extra ? liftsOf(day).find((l) => l.id === sel.place) : undefined;
  const selLift: Lift | null = !sel ? null
    : selMark ? (selMark.ex === selPlan?.id ? selPlan! : selMark.ex === selPlan?.backup.id ? selPlan!.backup : own(selMark.ex, selMark.name))
      : selPlan ? liftAt(selPlan) : extraLift(sel.place);
  const selW = selMark ? selMark.w : selLift ? weightNow(selLift, selRow, ui.weight[selLift.id]) : null;

  function setWeight(w: number | null) {
    if (!sel || !selLift) return;
    if (selMark && sel.idx != null) post(sel.place, sel.idx, selLift, w, selMark.r, true, sel.extra);
    const id = selLift.id;
    setUi((u) => ({ ...u, weight: { ...u.weight, [id]: w } }));
  }
  function setReps(r: number) { if (sel?.idx != null && selLift && selMark) post(sel.place, sel.idx, selLift, selMark.w, r, true, sel.extra); }
  function undo() {
    if (sel?.idx == null || !selLift) return;
    post(sel.place, sel.idx, selLift, null, null, false, sel.extra);
    startRest(0);
    setSel(null);
  }

  /* ---- another lift ---- */
  /** Where a lift already is today: the number of its stop, or 0 for one he added. */
  const placeOf = (id: string): number | null => {
    const b = day.blocks.findIndex((x) => x.lifts.some((l) => l.id === id || liftAt(l).id === id));
    return b >= 0 ? b + 1 : extraIds.includes(id) ? 0 : null;
  };
  function goTo(id: string) {
    const at = placeOf(id);
    setSheet(null); setSel(null);
    if (at) setOpen(at - 1);
    requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById(at ? `stop-${at - 1}` : `extra-${id}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' })));
  }
  function swapTo(place: string, id: string, name?: string) {
    setUi((u) => ({ ...u, swap: { ...u.swap, [place]: id }, skip: { ...u.skip, [place]: false }, own: name ? { ...u.own, [id]: name } : u.own }));
    setSheet(null); setSel(null);
  }
  function skip(place: string, yes: boolean) {
    const skips = { ...ui.skip, [place]: yes };
    setUi((u) => ({ ...u, skip: skips }));
    setSheet(null); setSel(null);
    const next = nextStep(day, state.rows, skips, open);
    if (next && next.block !== open) setOpen(next.block);
  }
  function add(id: string, name?: string) {
    setUi((u) => ({ ...u, extra: [...new Set([...u.extra, id])], own: name ? { ...u.own, [id]: name } : u.own }));
    setSheet(null);
    requestAnimationFrame(() => document.getElementById(`extra-${id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
  }

  async function finish() {
    setAsking(false); setSel(null); startRest(0); setNotice(null);
    setFinished(true); setLookBack(false);
    window.scrollTo({ top: 0 });
    void sendNote();
    await saveFinish(`finish:${date}:${key}`, '/gym/api/finish', { date, day: key, status: 'finished' });
  }

  /* Left open overnight, the page starts over on the new day. Never in the middle of a workout, and only once something
     answers: a reload without signal is the browser's own error page. Until then it shows no workout to log into. */
  const check = useCallback(async () => {
    if (document.visibilityState !== 'visible') return;
    /* What he did meanwhile in another tab of this phone. */
    const there = readJson<DayState>(logKey(date));
    if (there) setState((s) => merge(s, there));
    const d = new Date(nowMs() - 6 * 3600_000).toISOString().slice(0, 10);
    const marks = [...Object.values(state.rows), ...Object.values(state.extras)].flat().filter(isDone);
    if (d <= date || marks.some((m) => nowMs() - m.at < 3 * 3600_000)) return;
    setStale('asking');
    const answered = await fetch('/manifest.webmanifest', { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(4000) }).then((r) => r.ok, () => false);
    if (answered) window.location.reload(); else setStale('offline');
  }, [date, state]);
  useEffect(() => {
    const go = () => { void check(); };
    document.addEventListener('visibilitychange', go);
    window.addEventListener('online', go);
    return () => { document.removeEventListener('visibilitychange', go); window.removeEventListener('online', go); };
  }, [check]);

  const banner = error ? (
    error === 'locked' || error.startsWith('failed') || !onPhone
      ? <SaveBlocked err={error} noun="set" queued={waiting} onRetry={() => retry()} loginHref="/login?to=/gym" sticky kept={onPhone ? 'device' : 'screen'} />
      : <p className="gym-wait" role="status">No signal. {waiting === 0 ? 'What you did is' : waiting === 1 ? '1 set is' : `${waiting} sets are`} kept on this phone and will save by {waiting > 1 ? 'themselves' : 'itself'}.</p>
  ) : null;

  if (stale === 'asking') return <p className="gym-wait" role="status">Opening today&apos;s workout.</p>;
  if (stale) {
    return (
      <>
        <p className="gym-wait" role="alert">No signal, and this page is from {dateText}. Today&apos;s opens as soon as there is signal.</p>
        <button type="button" className="gym-finish" onClick={() => void check()}>Try again</button>
      </>
    );
  }

  const rowOf = (place: string, l: Lift, planned: number, row: Row | undefined, extra: boolean, block: number, liftIdx: number) => {
    const total = Math.max(planned + (ui.more[place] ?? 0), row?.length ?? 0);
    const full = doneIn(row).length >= total;
    return (
      <div className="gym-sets">
        {Array.from({ length: total }, (_, i) => i + 1).map((idx) => {
          const m = row?.[idx - 1];
          const did = isDone(m);
          const isNext = !extra && step?.block === block && step.lift === liftIdx && step.set === idx;
          const unit = l.seconds ? 'sec' : l.perSide ? 'each side' : 'reps';
          return (
            <button
              key={idx} type="button" data-set={`${place}:${idx}`}
              className={`gym-set${did ? ' did' : ''}${isNext ? ' now' : ''}${sel?.place === place && sel.idx === idx ? ' sel' : ''}`}
              aria-label={did ? `${m.name}, set ${idx}: ${setsText([{ w: m.w, r: m.r! }])}. Tap to change` : `${l.name}, set ${idx}: tap when you did ${l.target.r} ${unit}`}
              onClick={() => tap(place, idx, l, row, extra, extra ? null : { block, lift: liftIdx, set: idx })}
            >
              <b>{did ? num(m.r!) : l.target.r}</b>
              <small>{did ? (m.w != null && m.w > 0 ? `${num(m.w)} kg` : 'done') : unit}</small>
            </button>
          );
        })}
        {full && total < 8 && (
          <button type="button" className="gym-more" aria-label={`One more set of ${l.name}`} onClick={() => setUi((u) => ({ ...u, more: { ...u.more, [place]: total - planned + 1 } }))}>+</button>
        )}
      </div>
    );
  };

  const card = (place: string, l: Lift, planned: number, row: Row | undefined, extra: boolean, block: number, liftIdx: number, plan?: PlanLift) => {
    const w = weightNow(l, row, ui.weight[l.id]);
    const before = plan ? doneIn(row).filter((m) => m.ex !== l.id) : [];
    const plates = platesText(w, l.kind, gear);
    const skipped = !!ui.skip[place];
    return (
      <div className={`gym-lift${skipped ? ' off' : ''}`} key={place} id={extra ? `extra-${place}` : undefined} data-lift={l.id}>
        <div className="gym-lift-top">
          <h3>{l.name}</h3>
          {l.kind !== 'body' && !skipped && (
            <button type="button" className="gym-weight tnum" onClick={() => setSel({ place, idx: null, extra })} aria-label={w == null ? `Set the weight for ${l.name}` : `${num(w)} ${l.unit}. Tap to change the weight`}>
              {w == null ? 'Set the weight' : <><b>{num(w)}</b> {l.unit}</>}
            </button>
          )}
        </div>
        {skipped ? (
          <p className="gym-small">Skipped today. <button type="button" className="gym-link" onClick={() => skip(place, false)}>Bring it back</button></p>
        ) : (
          <>
            {plates && <p className="gym-small tnum">{plates.charAt(0).toUpperCase() + plates.slice(1)}</p>}
            {plan && (l.id !== plan.id || before.length > 0) && (
              <p className="gym-small">
                {l.id !== plan.id ? `Instead of ${low(plan.name)}. ` : ''}
                {[...new Set(before.map((m) => m.ex))].map((ex) => { const s = before.filter((m) => m.ex === ex); return `Already done: ${low(plan.id === ex ? plan.name : s[0]!.name)} ${setsText(s.map((m) => ({ w: m.w, r: m.r! })), l.seconds)}. `; })}
              </p>
            )}
            {l.target.w === w && !doneIn(row).length && (plan?.note && l.id === plan.id ? <p className="gym-small">{plan.note}</p> : l.target.move === 'up' ? <p className="gym-small live">Up from last time.</p> : null)}
            {rowOf(place, l, planned, row, extra, block, liftIdx)}
            <div className="gym-lift-links">
              {plan && <button type="button" className="gym-link" onClick={() => setSheet({ kind: 'how', place })}>How to</button>}
              {plan && doneIn(row).length < planned && <button type="button" className="gym-link" onClick={() => setSheet({ kind: 'swap', place })}>Swap</button>}
              {extra && !doneIn(row).length && <button type="button" className="gym-link" onClick={() => setUi((u) => ({ ...u, extra: u.extra.filter((x) => x !== place) }))}>Remove</button>}
            </div>
          </>
        )}
      </div>
    );
  };

  const note = (
    <div className="gym-note">
      <label htmlFor="gym-note">Anything to remember about today?</label>
      <textarea id="gym-note" rows={2} maxLength={5000} value={draft} onChange={(e) => typeNote(e.target.value)} />
      {draft.trim() !== '' && <button type="button" onClick={() => void sendNote()}>Save note</button>}
      {said.map((x) => <p className="gym-small" role="status" key={x.id}>{!owed.has(x.id) ? 'Saved' : error ? 'Kept on this phone until it saves' : 'Saving'}: {x.text}</p>)}
    </div>
  );

  /* ---- after Finish ---- */
  if (shown) {
    const list = [
      ...liftsOf(day).map((l) => ({ l, row: state.rows[l.id] })),
      ...extraIds.map((id) => ({ l: null, row: state.extras[id] })),
    ].flatMap(({ l, row }) => {
      const did = doneIn(row);
      return [...new Set(did.map((m) => m.ex))].map((ex) => {
        const lift = l && ex === l.id ? l : l && ex === l.backup.id ? l.backup : own(ex, did.find((m) => m.ex === ex)!.name);
        const sets = did.filter((m) => m.ex === ex).map((m) => ({ w: m.w, r: m.r! }));
        const next = l && ex === l.id
          ? nextTarget(l.rx, [{ date, sets: setsOf(state, ex) }, ...l.turns], date, gear, [...l.known, ...sets.flatMap((s) => (s.w ? [s.w] : []))]) : null;
        return { lift, sets, next };
      });
    });
    const counted = n.done + n.extra >= countsFrom;
    const after = days[counted ? dayAfter(key) : due];
    return (
      <>
        {banner}
        <p className="gym-when">{dateText}</p>
        <h1>{day.title}, done</h1>
        <p className="gym-count tnum"><b>{n.done}</b> of {n.planned} sets{n.extra ? `, plus ${n.extra}` : ''}</p>
        <div className="gym-sum" role="table" aria-label="What you did">
          {list.map(({ lift, sets, next }) => (
            <div className="gym-sum-row" role="row" key={lift.id}>
              <span className="gym-sum-name" role="cell">{lift.name}</span>
              <span className="gym-sum-did tnum" role="cell">{setsText(sets, lift.seconds)}</span>
              {next && <span className={`gym-sum-next tnum${next.move === 'up' ? ' live' : ''}`} role="cell">Next time {next.w != null ? `${num(next.w)} × ` : ''}{next.r}{lift.seconds ? ' s' : ''}</span>}
            </div>
          ))}
        </div>
        {note}
        <p className="gym-next">{counted ? <>Next workout: <b>{after.title}</b>.</> : <>Under {countsFrom} sets, so <b>{after.title}</b> {due === key ? 'comes again next time' : 'comes next'}.</>}</p>
        <button type="button" className="gym-link" onClick={() => setLookBack(true)}>Fix or add a set</button>
      </>
    );
  }

  /* ---- the workout ---- */
  const first = day.blocks[0]!.lifts[0]!;
  const firstLift = liftAt(first);
  const warm = !doneIn(state.rows[first.id]).length ? warmupText(weightNow(firstLift, undefined, ui.weight[firstLift.id]), firstLift.kind, gear) : null;
  const stepLift = step ? liftAt(day.blocks[step.block]!.lifts[step.lift]!) : null;
  const stepW = step && stepLift ? weightNow(stepLift, state.rows[day.blocks[step.block]!.lifts[step.lift]!.id], ui.weight[stepLift.id]) : null;
  const nextText = stepLift ? `${stepLift.name}, ${stepW != null ? `${num(stepW)}\u00a0×\u00a0` : ''}${stepLift.target.r}${stepLift.seconds ? ' seconds' : ''}` : null;
  /* Which set the button logs: during a rest a first-time reader could not tell if it was the one just done. */
  const which = step ? `set ${step.set} of ${day.blocks[step.block]!.lifts[step.lift]!.sets}` : '';
  const status = selMark ? (owed.has(`set:${date}:${selMark.ex}:${selMark.n ?? sel!.idx}`) ? (error ? 'Kept on this phone' : 'Saving') : 'Saved') : null;

  return (
    <>
      {banner}
      <p className="gym-when">{weekText}</p>
      <h1>{day.title}</h1>
      <p className="gym-count tnum">{started ? <><b>{n.done}</b> of {n.planned} sets{n.extra ? `, plus ${n.extra}` : ''}</> : <>{n.planned} sets, about {Math.round(n.planned * 3 / 5) * 5} minutes</>}</p>
      {review && !started && <p className="gym-review">{review}</p>}
      {notice && <p className="gym-wait" role="alert">{notice}</p>}

      <ol className="gym-stops">
        {day.blocks.map((b, i) => {
          const isOpen = open === i;
          const planned = b.lifts.reduce((a, l) => a + (ui.skip[l.id] ? 0 : l.sets), 0);
          const did = b.lifts.reduce((a, l) => a + doneIn(state.rows[l.id]).length, 0);
          const over = !stepIn(day, i, state.rows, ui.skip);
          const names = b.lifts.map((l) => liftAt(l).name);
          return (
            <li key={i} id={`stop-${i}`} className={`gym-stop${isOpen ? ' open' : ''}${over ? ' over' : ''}`}>
              <button type="button" className="gym-stop-head" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? -1 : i)}>
                <span className="gym-stop-n tnum">{over ? '✓' : i + 1}</span>
                <span className="gym-stop-t">
                  <b>{b.place}</b>
                  {!isOpen && <span>{names[0]} + {low(names[1]!)}</span>}
                </span>
                {did > 0 && !over && <span className="gym-stop-c tnum">{did} of {planned} sets</span>}
              </button>
              {isOpen && (
                <div className="gym-stop-in">
                  {i === 0 && warm && <p className="gym-small tnum">Warm up first: {warm}.</p>}
                  <p className="gym-small">One set of each, then rest {b.rest === 120 ? '2 minutes' : `${b.rest} seconds`}. Three rounds.</p>
                  {b.lifts.map((l, j) => card(l.id, liftAt(l), l.sets, state.rows[l.id], false, i, j, l))}
                </div>
              )}
            </li>
          );
        })}
      </ol>

      {extraIds.length > 0 && (
        <section className="gym-extra">
          <h2>Also today</h2>
          {extraIds.map((id) => card(id, extraLift(id), 3, state.extras[id], true, -1, 0))}
        </section>
      )}

      <div className="gym-end">
        {asking ? (
          <div className="gym-ask" role="alertdialog" aria-label="Finish now?">
            <p>{n.planned - n.done} {n.planned - n.done === 1 ? 'set is' : 'sets are'} not done.{n.done + n.extra < countsFrom ? ` With under ${countsFrom} sets, ${due === key ? 'this workout comes again next time' : `the next workout is still: ${days[due].title}`}.` : ''}</p>
            <div className="gym-two">
              <button type="button" className="primary" onClick={() => void finish()}>Finish anyway</button>
              <button type="button" onClick={() => setAsking(false)}>Keep going</button>
            </div>
          </div>
        ) : started && step ? (
          <button type="button" className="gym-finish" onClick={() => setAsking(true)}>Finish workout</button>
        ) : null}
        <button type="button" className="gym-link" onClick={() => setSheet({ kind: 'add' })}>Add a lift</button>
        {!started && (
          <p className="gym-other"><span>Another workout today:</span>{Object.values(days).filter((d) => d.key !== key).map((d) => (
            <button type="button" className="gym-link" key={d.key} onClick={() => { setUi((u) => ({ ...u, day: d.key })); setState({ rows: {}, extras: {} }); setOpen(0); setSel(null); window.scrollTo({ top: 0 }); }}>{d.title}</button>
          ))}</p>
        )}
      </div>
      {note}

      {(sel || step || started) && (
        <div className={`gym-bar${sel ? ' big' : ''}`} role="region" aria-label="This set">
          {sel && selLift && (
            <div className="gym-fix">
              <div className="gym-fix-top">
                {/* The set behind him, said as such: a first-time reader took the bigger half for the lift to do now. */}
                <span>{status ? <em>{status}: {low(selLift.name)}, set {sel.idx}</em> : <b>{selLift.name}</b>}</span>
                {selMark && <button type="button" className="gym-link" onClick={undo}>Undo</button>}
                <button type="button" className="gym-link" onClick={() => setSel(null)}>OK</button>
              </div>
              {selW == null && selLift.kind !== 'body' && <p className="gym-small">What weight? It is remembered for the next time.</p>}
              {selMark && <Reps value={selMark.r ?? 0} target={selLift.target.r} step={selLift.seconds ? 5 : 1} key={`r:${sel.place}:${sel.idx}`} onPick={setReps} />}
              {selLift.kind !== 'body' && (
                <Weight key={`w:${selLift.id}:${sel.idx}`} value={selW} unit={selLift.unit} onSet={setWeight}
                  down={selW == null ? null : down(selW, selLift.kind, gear, selLift.known)} up={selW == null ? null : up(selW, selLift.kind, gear, selLift.known)} />
              )}
            </div>
          )}
          {nextText && (
            <div className="gym-now">
              <p className="tnum">
                <span>{resting ? <>Rest <b className="live" role="timer">{clock(left)}</b>, then {which}</> : rest ? `Rest is over. Now ${which}` : `Now, ${which}`}</span>
                <b>{nextText}</b>
              </p>
              <button type="button" className={resting ? undefined : 'primary'} data-next onClick={doNext}>Set done</button>
            </div>
          )}
          {started && !step && <button type="button" className="gym-finish primary" onClick={() => void finish()}>Every set is done. Finish</button>}
        </div>
      )}

      {sheet?.kind === 'how' && (() => { const l = liftsOf(day).find((x) => x.id === sheet.place)!; return <HowSheet lift={liftAt(l)} why={liftAt(l).id === l.id ? l.why : null} onClose={() => setSheet(null)} />; })()}
      {sheet?.kind === 'swap' && (() => { const l = liftsOf(day).find((x) => x.id === sheet.place)!; const at = liftAt(l); return (
        <SwapSheet plan={l} current={at} gear={gear} others={everyLift} placeOf={placeOf} onGo={goTo} backupFree={!inUse.has(l.backup.id)}
          onPick={(id, name) => swapTo(l.id, id, name)} onSkip={() => skip(l.id, true)} onClose={() => setSheet(null)} />
      ); })()}
      {sheet?.kind === 'add' && <AddSheet others={everyLift} placeOf={placeOf} onGo={goTo} onPick={add} onClose={() => setSheet(null)} />}
    </>
  );
}

/** The reps he did, one tap: seven numbers around what was asked, and further when he goes to an end. */
function Reps({ value, target, step, onPick }: { value: number; target: number; step: number; onPick: (r: number) => void }) {
  const [mid, setMid] = useState(target);
  const start = Math.max(step, mid - 3 * step);
  const list = Array.from({ length: 7 }, (_, i) => start + i * step);
  return (
    <div className="gym-reps" role="group" aria-label={step === 5 ? 'Seconds' : 'Reps'}>
      {list.map((r) => (
        <button type="button" key={r} aria-pressed={r === value} className={r === value ? 'on' : ''} onClick={() => { onPick(r); if (r === list[0] || r === list[6]) setMid(r); }}>{r}</button>
      ))}
    </div>
  );
}

/** Minus, the number (tap it to type), plus. */
function Weight({ value, unit, down: lower, up: higher, onSet }: { value: number | null; unit: string; down: number | null; up: number | null; onSet: (w: number | null) => void }) {
  const [text, setText] = useState<string | null>(null);
  const commit = () => {
    if (text == null) return;
    const v = Number(text.replace(',', '.'));
    if (text.trim() !== '' && Number.isFinite(v) && v > 0 && v <= 1000 && v !== value) onSet(num2(v));
    setText(null);
  };
  return (
    <div className="gym-kg">
      <button type="button" aria-label="Lighter" disabled={lower == null || lower === value} onClick={() => { setText(null); if (lower != null) onSet(lower); }}>−</button>
      <label>
        <input className="tnum" inputMode="decimal" style={{ width: `${Math.max(2, (text ?? (value == null ? 'kg' : num(value))).length) + 0.8}ch` }} value={text ?? (value == null ? '' : num(value))} placeholder="kg" aria-label="Weight"
          onFocus={(e) => { setText(value == null ? '' : num(value)); const el = e.currentTarget; requestAnimationFrame(() => el.select()); }}
          onChange={(e) => setText(e.target.value.replace(/[^\d.,]/g, '').slice(0, 6))}
          onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
        <span>{unit}</span>
      </label>
      <button type="button" aria-label="Heavier" disabled={higher == null || higher === value} onClick={() => { setText(null); if (higher != null) onSet(higher); }}>+</button>
    </div>
  );
}
const num2 = (v: number) => Math.round(v * 100) / 100;
