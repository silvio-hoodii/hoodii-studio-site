/* WHAT TO LIFT NEXT TIME, worked out from what he did last time. One rule, the one written on /gym/program.
 *
 *   Every set reached the top of the range  -> the next weight up, back to the bottom of the range.
 *   Otherwise                               -> the same weight, one more rep than the lowest set.
 *   Three workouts in a row without a gain  -> about a tenth lighter, then build again.
 *   Two weeks or more away from the lift    -> about a tenth lighter.
 *
 * It reads the weight he USED, never the weight it asked for: he corrects a number once and everything after
 * it follows. Pure, no database and no clock, so every line of it is tested (next.test.ts). */
import { lighter, up, type Gear, type Kind } from './weights.mts';

export interface DoneSet { w: number | null; r: number }
/** One workout's sets of one lift. Newest first wherever a list of these is passed. */
export interface Turn { date: string; sets: DoneSet[] }
export interface Rx {
  sets: number;
  reps: [number, number];
  kind: Kind;
  /** 's' when the number is seconds: it climbs in fives. */
  unit?: 's';
  start: { w: number | null; r: number };
  /** The heaviest there is. At the top of the range it stays there. */
  cap?: number;
}
export interface Target { w: number | null; r: number; why: string; move: 'start' | 'up' | 'same' | 'down' }

const REP_WORD = (n: number, unit?: 's') => (unit === 's' ? `${n} seconds` : `${n} ${n === 1 ? 'rep' : 'reps'}`);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);

/** The weight most of the sets were done at; a tie goes to the heavier one. */
export function workWeight(sets: DoneSet[]): number | null {
  const n = new Map<number, number>();
  for (const s of sets) if (s.w != null) n.set(s.w, (n.get(s.w) ?? 0) + 1);
  let best: number | null = null;
  for (const [w, c] of n) if (best == null || c > n.get(best)! || (c === n.get(best)! && w > best)) best = w;
  return best;
}

/** The sets that count for the step: at the working weight or heavier. */
const atWork = (t: Turn, w: number | null) => t.sets.filter((s) => (w == null ? true : (s.w ?? 0) >= w));
const total = (t: Turn, w: number | null) => atWork(t, w).reduce((a, s) => a + s.r, 0);

export function nextTarget(rx: Rx, turns: Turn[], today: string, gear: Gear, known: number[] = []): Target {
  const [lo, hi] = rx.reps;
  const done = turns.map((t) => ({ ...t, sets: t.sets.filter((s) => s.r > 0) })).filter((t) => t.sets.length);
  const last = done[0];
  if (!last) return { w: rx.start.w, r: rx.start.r, move: 'start', why: 'Your starting weight.' };

  const w = rx.kind === 'body' ? null : workWeight(last.sets) ?? rx.start.w;
  const sets = atWork(last, w);
  const low = sets.length ? Math.min(...sets.map((s) => s.r)) : lo;
  const one = rx.unit === 's' ? 5 : 1;
  const more = Math.min(hi, Math.max(lo, low + one));

  const gap = daysBetween(last.date, today);
  if (gap >= 14 && w != null) {
    const l = lighter(w, rx.kind, gear, known);
    return { w: l, r: Math.min(hi, Math.max(lo, low)), move: l < w ? 'down' : 'same', why: `${gap} days since the last time, so it starts a little lighter.` };
  }

  if (sets.length >= rx.sets && low >= hi) {
    const u = w == null || (rx.cap != null && w >= rx.cap) ? null : up(w, rx.kind, gear, known);
    if (w != null && u != null && u > w) return { w: u, r: lo, move: 'up', why: `You did ${REP_WORD(hi, rx.unit)} in every set, so the weight goes up.` };
    return { w, r: hi, move: 'same', why: w == null ? `You are at the top. Make it harder: see How to.` : `You are at the heaviest one here. Slow the way down.` };
  }

  /* Stuck: the newest workout is no better than either of the two before it, at the same weight. */
  const same = done.slice(0, 3).filter((t) => (rx.kind === 'body' ? true : workWeight(t.sets) === w));
  if (w != null && same.length === 3 && done.length >= 3 && same.every((t) => atWork(t, w).length >= rx.sets)
    && total(same[0]!, w) <= total(same[1]!, w) && total(same[1]!, w) <= total(same[2]!, w)) {
    const l = lighter(w, rx.kind, gear, known);
    if (l < w) return { w: l, r: hi, move: 'down', why: 'Three workouts without a gain: a little lighter, more reps, then up again.' };
  }

  if (low < lo) return { w, r: lo, move: 'same', why: `Same weight. Get every set to ${REP_WORD(lo, rx.unit)} first.` };
  return { w, r: more, move: 'same', why: sets.length < rx.sets && low >= hi ? `Same weight, this time in all ${rx.sets} sets.` : `Your lowest set was ${low}, so this time ${more}.` };
}

/** A rough one-rep strength number, only ever used to compare him with himself. */
export const strength = (s: DoneSet): number => (s.w ?? 0) * (1 + Math.min(s.r, 12) / 30);
export const bestSet = (sets: DoneSet[]): DoneSet | null => sets.reduce<DoneSet | null>((b, s) => (s.r > 0 && (!b || strength(s) > strength(b) || (strength(s) === strength(b) && s.r > b.r)) ? s : b), null);
