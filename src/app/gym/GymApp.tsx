'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import SaveBlocked from '@/components/SaveBlocked';
import { nextTarget } from '@/lib/gym/next.mts';
import { dayAfter, type DayKey } from '@/lib/gym/rotation.mts';
import {
  counts, doneIn, follow, fromSaved, isDone, lifts as liftsOf, low, merge, nextStep, num, numberOf, posOf, repsNow, setsOf, setsText, weightNow,
  type DayState, type Mark, type Row,
} from '@/lib/gym/session.mts';
import type { Lift, PlanDay, PlanLift, SavedSet } from '@/lib/gym/types';
import { apart, beside, platesText, warmupText, type Gear } from '@/lib/gym/weights.mts';
import { ringIn, stopRing, useWakeLock } from './clock-kit';
import { Pad, Pick, typed, type Typing } from './Panel';
import { AddSheet, HowSheet, SwapSheet } from './Sheets';
import { useSaves, type Refused } from './use-saves';
import { useTaps } from './use-taps';

/* THE WORKOUT, ONE SCREEN. The logging was rebuilt on 2026-12-26, two days after the page, on his words: "so many steps to log
 * something". That day he logged five sets and went back to three of them, because the page saved a set first and
 * let him correct it after. What it holds to:
 *
 *   Above: the workout, all of it, one line a lift. Below: the ONE set he is on. Nothing about another set is ever down there.
 *   The numbers first, then Save. Nothing is saved that he has not seen.
 *   A number changes one way everywhere: tap the one beside it, or tap it and type (Panel.tsx).
 *   Any lift is one tap away, in any order, and the page follows him. The pair alternates by itself until he goes past it.
 *   A set that was wrong: tap it, and the same panel fixes it. */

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
  /** His own device: what he taps is kept (use-taps.ts). */
  mine: boolean;
}

interface Ui {
  /** Place in the plan -> the lift he is doing there instead. */
  swap: Record<string, string>;
  skip: Record<string, boolean>;
  /** Lifts he added, in order. */
  extra: string[];
  /** A weight and reps he set for the next set, by lift. */
  weight: Record<string, number | null>;
  reps: Record<string, number>;
  /** The lift he is on: his own pick, or the one that follows. Null: the first with sets left. */
  at: Place | null;
  /** Pairs he goes through one lift at a time, by the number of the pair. */
  alone: Record<number, boolean>;
  /** Names of lifts that are in no list, by id. */
  own: Record<string, string>;
  rest: { until: number; total: number } | null;
  /** When this phone first wrote on a set, by its key; 0 for one it already saw saved. The server uses it to refuse a set
   *  over numbers this page never showed him (another tab, another phone). */
  first: Record<string, number>;
  day?: DayKey;
}
/** Set 11 is the number of the same lift in a second place (numberOf), so a place holds ten. */
const MOST = 10;
/** `extra` when it is a lift he added. */
interface Place { id: string; extra: boolean }
const EMPTY_UI: Ui = { swap: {}, skip: {}, extra: [], weight: {}, reps: {}, at: null, alone: {}, own: {}, rest: null, first: {} };
const NOTHING: DayState = { rows: {}, extras: {} };
/** A saved set, open to be fixed. */
interface Fix extends Place { idx: number; w: number | null; r: number }
/** The set just saved: said, and taken back with one tap. */
interface Last extends Place { idx: number; key: string; lift: Lift; w: number | null; r: number }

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

function Workout({ days, others, gear, date, dateText, dayKey: suggested, due, saved, ended: endedAtLoad, weekText, countsFrom, review, mine, ready }: Props & { ready: boolean }) {
  const [ui, setUiState] = useState<Ui>(() => ({ ...EMPTY_UI, ...(ready ? readJson<Ui>(uiKey(date)) ?? {} : {}) }));
  const setUi = useCallback((f: (u: Ui) => Ui) => setUiState((u) => { const n = f(u); writeJson(uiKey(date), n); return n; }), [date]);

  const anySaved = saved.some((s) => s.done || (s.r ?? 0) > 0);
  const key: DayKey = anySaved ? suggested : ui.day && days[ui.day] ? ui.day : suggested;
  const day = days[key];

  const [state, setState] = useState<DayState>(() => {
    const server = fromSaved(day, saved);
    return ready ? merge(server, readJson<DayState>(logKey(date)) ?? NOTHING) : server;
  });
  const [fix, setFix] = useState<Fix | null>(null);
  const [last, setLast] = useState<Last | null>(null);
  const [typing, setTyping] = useState<Typing | null>(null);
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
  useTaps(date, ready && mine);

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

  /* ---- where he is ---- */
  const planLift = (id: string) => liftsOf(day).find((l) => l.id === id);
  const blockOf = (id: string) => day.blocks.findIndex((b) => b.lifts.some((l) => l.id === id));
  const chosen = ui.at && (ui.at.extra ? extraIds.includes(ui.at.id) : !!planLift(ui.at.id) && !ui.skip[ui.at.id]) ? ui.at : null;
  const n = counts(day, state);
  const step = nextStep(day, state.rows, ui.skip, chosen && !chosen.extra ? blockOf(chosen.id) : 0);
  const at: Place | null = chosen ?? (step ? { id: day.blocks[step.block]!.lifts[step.lift]!.id, extra: false } : null);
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

  /* ---- the set in the panel ---- */
  const plan = at && !at.extra ? planLift(at.id) : undefined;
  const row = at ? (at.extra ? state.extras : state.rows)[at.id] : undefined;
  const fixing = fix && at && fix.id === at.id && fix.extra === at.extra ? fix : null;
  const fixMark = fixing ? row?.[fixing.idx - 1] ?? null : null;
  const lift: Lift | null = !at ? null
    : fixMark ? (fixMark.ex === plan?.id ? plan! : fixMark.ex === plan?.backup.id ? plan!.backup : own(fixMark.ex, fixMark.name))
      : plan ? liftAt(plan) : extraLift(at.id);
  /* The first empty one: he may have taken back the first of three. */
  const slot = (r: Row | undefined) => { const i = Array.from({ length: (r?.length ?? 0) + 1 }, (_, k) => k).find((k) => !isDone(r?.[k])); return (i ?? 0) + 1; };
  const idx = fixing ? fixing.idx : slot(row);
  const w0 = fixing ? fixing.w : lift ? weightNow(lift, row, ui.weight[lift.id]) : null;
  const r0 = fixing ? fixing.r : lift ? repsNow(lift, row, ui.reps[lift.id]) : 0;
  const t = typed(typing);
  const w = typing?.what === 'w' && t != null ? t : w0, r = typing?.what === 'r' && t != null ? t : r0;

  /** What he chose, before it is saved. */
  function choose(what: 'w' | 'r', v: number) {
    if (!lift) return;
    const id = lift.id;
    if (fixing) setFix({ ...fixing, [what]: v });
    else setUi((u) => (what === 'w' ? { ...u, weight: { ...u.weight, [id]: v } } : { ...u, reps: { ...u.reps, [id]: v } }));
  }
  /** The keys close, and what was typed stays. */
  function settle() { if (typing && t != null) choose(typing.what, t); setTyping(null); }
  function pickNumber(what: 'w' | 'r', v: number) { if (typing && typing.what !== what) settle(); else setTyping(null); choose(what, v); }
  function openKeys(what: 'w' | 'r') { const same = typing?.what === what; settle(); if (!same) setTyping({ what, text: '' }); }

  function post(p: Place, i: number, l: Lift, weight: number | null, reps: number | null, done: boolean): string {
    const ms = nowMs(), num = numberOf(state, p.id, p.extra, i, l.id), k = `set:${date}:${l.id}:${num}`;
    const cur = (p.extra ? state.extras : state.rows)[p.id]?.[i - 1];
    const first = ui.first[k] ?? (isDone(cur) && cur.ex === l.id ? 0 : ms);
    if (ui.first[k] == null) setUi((u) => ({ ...u, first: { ...u.first, [k]: first } }));
    mark(p.id, i, { ex: l.id, name: l.name, w: weight, r: reps, done, at: ms, n: num }, p.extra);
    void save(k, '/gym/api/set', {
      date, day: key, dayTitle: day.title, exerciseId: l.id, exerciseName: l.name, setIdx: num, weight, reps, done,
      swappedFrom: !p.extra && p.id !== l.id ? p.id : null, suggW: l.target.w, suggR: l.target.r,
      ...(first ? { ifEmptyAt: new Date(first).toISOString() } : {}),
    });
    return k;
  }

  /** A second tap within a second is a slip of the thumb: the button already means the next set. */
  const lastDone = useRef(0);
  function saveSet() {
    if (!at || !lift || nowMs() - lastDone.current < 900) return;
    /* No weight known: the keys open once. Saved again without one, it goes without: some lifts here have none. */
    if (w == null && lift.kind !== 'body' && !fixing && typing?.what !== 'w') { setTyping({ what: 'w', text: '' }); return; }
    lastDone.current = nowMs();
    setNotice(null); setAsking(false); setTyping(null);
    const k = post(at, idx, lift, lift.kind === 'body' ? null : w, r, true);
    drop(`finish:${date}:${key}`);
    if (finished) { setFinished(false); setLookBack(false); }
    const id = lift.id;
    if (fixing) {
      setFix(null);
      /* The newest set fixed: the next one follows it. */
      if (fixing.idx === (row?.length ?? 0)) setUi((u) => { const reps = { ...u.reps }; delete reps[id]; return { ...u, weight: { ...u.weight, [id]: w }, reps }; });
      return;
    }
    setLast({ ...at, idx, key: k, lift, w: lift.kind === 'body' ? null : w, r });
    const mine: Row = Object.assign([...(row ?? [])], { [idx - 1]: { ex: id, name: lift.name, w, r, done: true, at: 0 } });
    let next: Place | null = at, rest = 90;
    if (at.extra) { if (doneIn(mine).length >= 3) next = null; } else {
      /* Two machines after a swap: one lift to its end, then the other. */
      const b = blockOf(at.id), [one, two] = day.blocks[b]!.lifts.map((l) => liftAt(l).held), f = follow(day, { ...state.rows, [at.id]: mine }, ui.skip, { block: b, lift: day.blocks[b]!.lifts.findIndex((l) => l.id === at.id) }, !!ui.alone[b] || apart(one, two));
      next = f ? { id: day.blocks[f.block]!.lifts[f.lift]!.id, extra: false } : null;
      rest = f?.rest ? day.blocks[b]!.rest : 0;
    }
    setUi((u) => { const reps = { ...u.reps }; delete reps[id]; return { ...u, at: next, weight: { ...u.weight, [id]: w }, reps }; });
    startRest(rest);
  }
  /** The set of a moment ago, or the one open to be fixed. */
  function takeBack(p: Place, i: number, l: Lift) {
    post(p, i, l, null, null, false);
    setUi((u) => ({ ...u, at: { id: p.id, extra: p.extra } }));
    setFix(null); setLast(null); setTyping(null); startRest(0);
  }
  function startRest(seconds: number) {
    const ms = nowMs();
    if (seconds > 0) { ringIn(seconds); setNow(ms); } else stopRing();
    setUi((u) => ({ ...u, rest: seconds > 0 ? { until: ms + seconds * 1000, total: seconds * 1000 } : null }));
  }

  /* ---- another lift ---- */
  /** He goes to a lift himself. From one of a pair to the other: from then on that pair goes one lift at a time. */
  function go(id: string, extra: boolean) {
    settle(); setFix(null); setLast(null);
    lastDone.current = 0; /* he moved: the next press is meant */
    const b = extra ? -1 : blockOf(id), past = b >= 0 && !!at && !at.extra && at.id !== id && blockOf(at.id) === b;
    setUi((u) => ({ ...u, at: { id, extra }, skip: { ...u.skip, [id]: false }, alone: past ? { ...u.alone, [b]: true } : u.alone }));
  }
  /** Where a lift already is today: the number of its pair, or 0 for one he added. */
  const placeOf = (id: string): number | null => {
    const b = day.blocks.findIndex((x) => x.lifts.some((l) => l.id === id || liftAt(l).id === id));
    return b >= 0 ? b + 1 : extraIds.includes(id) ? 0 : null;
  };
  function goTo(id: string) {
    const p = liftsOf(day).find((l) => l.id === id || liftAt(l).id === id);
    setSheet(null);
    go(p ? p.id : id, !p);
  }
  function swapTo(place: string, id: string, name?: string) {
    setTyping(null); setFix(null); setSheet(null);
    setUi((u) => ({ ...u, swap: { ...u.swap, [place]: id }, own: name ? { ...u.own, [id]: name } : u.own }));
  }
  function skip(place: string) {
    const skips = { ...ui.skip, [place]: true }, next = nextStep(day, state.rows, skips, blockOf(place));
    setTyping(null); setFix(null); setSheet(null);
    setUi((u) => ({ ...u, skip: skips, at: next ? { id: day.blocks[next.block]!.lifts[next.lift]!.id, extra: false } : null }));
  }
  function add(id: string, name?: string) {
    setTyping(null); setFix(null); setSheet(null); setLast(null);
    setUi((u) => ({ ...u, extra: [...new Set([...u.extra, id])], at: { id, extra: true }, own: name ? { ...u.own, [id]: name } : u.own }));
  }
  /* The line of the lift he is on stays in sight above the panel. */
  const atId = at?.id;
  useEffect(() => {
    if (!ready || !atId) return;
    const line = document.querySelector('.gym-row[aria-current]')?.getBoundingClientRect(), top = document.querySelector('.gym-bar')?.getBoundingClientRect().top ?? window.innerHeight;
    if (line && (line.top < 0 || line.bottom > top)) window.scrollBy({ top: line.top - Math.max(60, top / 3), behavior: 'smooth' });
  }, [atId, ready]);

  async function finish() {
    lastDone.current = 0;
    setAsking(false); setFix(null); setLast(null); setTyping(null); startRest(0); setNotice(null);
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
  const warm = at?.id === first.id && !doneIn(row).length && lift ? warmupText(w, lift.kind, gear) : null;
  const unitOf = (l: Lift) => (l.seconds ? 'seconds' : l.perSide ? 'reps each side' : 'reps');
  const line = (p: Place, l: Lift, planned: number) => {
    const rw = (p.extra ? state.extras : state.rows)[p.id], did = doneIn(rw).length, off = !p.extra && !!ui.skip[p.id], on = at?.id === p.id && at.extra === p.extra;
    const say = weightNow(l, rw, ui.weight[l.id]);
    return (
      <button type="button" key={p.id} className={`gym-row${did >= planned ? ' did' : ''}${off ? ' off' : ''}`} data-row={p.id} data-tap={`lift ${l.id}`} aria-current={on ? 'true' : undefined} onClick={() => go(p.id, p.extra)}>
        <span>{l.name}</span>
        <span className="tnum">{off ? 'Skipped' : did >= planned ? `${did} ✓` : did ? `${did} of ${planned}` : `${say != null ? `${num(say)} × ` : ''}${repsNow(l, rw, ui.reps[l.id])}${l.seconds ? ' s' : ''}`}</span>
      </button>
    );
  };
  const planned = plan ? plan.sets : 3, did = doneIn(row).length;
  const boxes = Math.min(MOST, Math.max(planned, row?.length ?? 0, idx));
  const known = lift ? [...lift.known, ...setsOf(state, lift.id).flatMap((s) => (s.w ? [s.w] : []))] : [];
  /* Two each way: from 64 to 77 is one tap. */
  const two = (dir: 0 | 1) => { const a = lift ? beside(w0, lift.kind, gear, known)[dir] : null, b = lift && a != null ? beside(a, lift.kind, gear, known)[dir] : null; return [a, b].flatMap((x) => (x == null ? [] : [x])); };
  const one = lift?.seconds ? 5 : 1;
  const plates = lift ? platesText(w, lift.kind, gear) : null;
  const why = !lift || did || fixing || lift.target.w !== w0 ? null : plan?.note && lift.id === plan.id ? plan.note : lift.target.pin ? lift.target.why : lift.target.move === 'up' ? 'Up from last time.' : null;
  const place = plan ? day.blocks[blockOf(plan.id)]!.place : null;
  const instead = plan && lift && lift.id !== plan.id ? `Instead of ${low(plan.name)}` : place && lift && !place.toLowerCase().startsWith(lift.name.toLowerCase()) ? place : null;
  const lines = [instead, plates && plates.charAt(0).toUpperCase() + plates.slice(1), warm && `Warm up first: ${warm}`, why?.replace(/\.$/, '')].filter(Boolean);

  return (
    <>
      {banner}
      <p className="gym-when">{weekText}</p>
      <h1>{day.title}</h1>
      <p className="gym-count tnum">{started ? <><b>{n.done}</b> of {n.planned} sets{n.extra ? `, plus ${n.extra}` : ''}</> : <>{n.planned} sets, about {Math.round(n.planned * 3 / 5) * 5} minutes</>}</p>
      {review && !started && <p className="gym-review">{review}</p>}
      {notice && <p className="gym-wait" role="alert">{notice}</p>}

      <ol className="gym-list">
        {day.blocks.map((b, i) => <li key={i}>{b.lifts.map((l) => line({ id: l.id, extra: false }, liftAt(l), l.sets))}</li>)}
        {extraIds.length > 0 && <li>{extraIds.map((id) => line({ id, extra: true }, extraLift(id), 3))}</li>}
      </ol>

      <div className="gym-end">
        <button type="button" className="gym-link" onClick={() => setSheet({ kind: 'add' })}>Add a lift</button>
        {!started && (
          <p className="gym-other"><span>Another workout today:</span>{Object.values(days).filter((d) => d.key !== key).map((d) => (
            <button type="button" className="gym-link" key={d.key} onClick={() => { setUi((u) => ({ ...u, day: d.key, at: null, alone: {} })); setState({ rows: {}, extras: {} }); setFix(null); setTyping(null); window.scrollTo({ top: 0 }); }}>{d.title}</button>
          ))}</p>
        )}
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
      </div>
      {note}

      {(at || started) && (
        <div className="gym-bar" role="region" aria-label="This set" data-lift={lift?.id} data-n={at ? idx : undefined}>
          {at && lift ? (
            <>
              <div className="gym-top">
                <h2>{lift.name}</h2>
                {(plan || lift.how) && <button type="button" className="gym-link" onClick={() => { settle(); setSheet({ kind: 'how', place: at.id }); }}>How to</button>}
                {plan && !fixing && did < planned && <button type="button" className="gym-link" onClick={() => { settle(); setSheet({ kind: 'swap', place: at.id }); }}>Swap</button>}
                {at.extra && !did && <button type="button" className="gym-link" onClick={() => { setTyping(null); setUi((u) => ({ ...u, at: null, extra: u.extra.filter((x) => x !== at.id) })); }}>Remove</button>}
              </div>
              {!typing && lines.length > 0 && <p className="gym-small tnum">{lines.join('. ')}.</p>}
              <div className="gym-sets">
                {Array.from({ length: boxes }, (_, i) => i + 1).map((i) => {
                  const m = row?.[i - 1], on = i === idx;
                  return isDone(m)
                    ? <button type="button" key={i} data-set={`${at.id}:${i}`} data-tap={`fix set ${i}`} className={`did tnum${on ? ' on' : ''}`} aria-label={`${m.name}, set ${i}: ${setsText([{ w: m.w, r: m.r! }])}. Tap to fix it`} onClick={() => { setTyping(null); setLast(null); setFix(on && fixing ? null : { ...at, idx: i, w: m.w, r: m.r! }); }}>{setsText([{ w: m.w, r: m.r! }], lift.seconds)}</button>
                    : <span key={i} data-set={`${at.id}:${i}`} className={on ? 'on' : ''}>Set {i}</span>;
                })}
              </div>
              {lift.kind !== 'body' && <Pick what="w" value={w0} unit={lift.unit} below={two(0)} above={two(1)} typing={typing} onPick={(v) => pickNumber('w', v)} onType={() => openKeys('w')} />}
              <Pick what="r" value={r0} unit={unitOf(lift)} below={[r0 - one, r0 - 2 * one].filter((x) => x > 0)} above={[r0 + one, r0 + 2 * one]} typing={typing} onPick={(v) => pickNumber('r', v)} onType={() => openKeys('r')} />
              {typing && <Pad typing={typing} onChange={(text) => setTyping({ ...typing, text })} />}
              <button type="button" className="gym-save primary" disabled={idx > MOST} data-next data-tap={fixing ? 'save fix' : 'save set'} onClick={saveSet}>{fixing ? `Fix set ${idx}` : idx > MOST ? `${MOST} sets is the most` : `Save set ${idx}`}</button>
            </>
          ) : <button type="button" className="gym-finish primary" onClick={() => void finish()}>Every set is done. Finish</button>}
          <div className="gym-foot">
            {fixing && at && lift ? (
              <><button type="button" className="gym-link" onClick={() => takeBack(at, idx, lift)}>Delete set {idx}</button><button type="button" className="gym-link" onClick={() => { setTyping(null); setFix(null); }}>Cancel</button></>
            ) : (
              <>
                {last ? <span className="gym-last tnum" role="status">{!owed.has(last.key) ? 'Saved' : error ? 'Kept on this phone' : 'Saving'}: {low(last.lift.name)} {setsText([{ w: last.w, r: last.r }], last.lift.seconds)} <button type="button" className="gym-link" onClick={() => takeBack(last, last.idx, last.lift)}>Undo</button></span> : <span />}
                {resting ? <span className="gym-rest">Rest <b role="timer" className="tnum">{clock(left)}</b></span> : rest ? <span className="gym-rest">Rest is over</span> : null}
              </>
            )}
          </div>
        </div>
      )}

      {sheet?.kind === 'how' && (() => { const l = planLift(sheet.place), x = l ? liftAt(l) : extraLift(sheet.place); return <HowSheet lift={x} why={l && x.id === l.id ? l.why : null} onClose={() => setSheet(null)} />; })()}
      {sheet?.kind === 'swap' && (() => { const l = planLift(sheet.place)!; const x = liftAt(l); return (
        <SwapSheet plan={l} current={x} gear={gear} others={everyLift} placeOf={placeOf} onGo={goTo} backupFree={!inUse.has(l.backup.id)}
          onPick={(id, name) => swapTo(l.id, id, name)} onSkip={() => skip(l.id)} onClose={() => setSheet(null)} />
      ); })()}
      {sheet?.kind === 'add' && <AddSheet others={everyLift} placeOf={placeOf} onGo={goTo} onPick={add} onClose={() => setSheet(null)} />}
    </>
  );
}
