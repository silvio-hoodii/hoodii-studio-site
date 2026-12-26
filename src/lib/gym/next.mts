/* WHAT TO LIFT NEXT TIME, worked out from what he did last time. One rule, the one written on /gym/program.
 *
 *   Every set reached the top of the range  -> the next weight up, back to the bottom of the range.
 *   Otherwise                               -> the same weight, one more rep than the lowest set.
 *   Two workouts in a row under the range,
 *   the second no better than the first     -> one weight down.
 *   Three workouts in a row without a gain  -> about a tenth lighter, then build again.
 *   Two weeks or more away from the lift    -> about a tenth lighter.
 *
 * It reads the weight he USED, never the weight it asked for: he corrects a number once and everything after
 * it follows. DOING MORE NEVER COSTS HIM: a heavier last set counts for at least what it is worth at the working weight, and
 * of four sets the best three are judged. (Until 2026-12-24 night "80 x 9, 9, then 100 x 5" asked for 80 x 6.)
 * Pure, no database and no clock, so every line of it is tested (engine.test.ts). */
import { down, lighter, up, type Gear, type Kind } from './weights.mts';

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
  /** The one weight there is for this lift: only the reps or the seconds move. */
  cap?: number;
}
export interface Target { w: number | null; r: number; why: string; move: 'start' | 'up' | 'same' | 'down';
  /** He earned the next pin, and nobody knows what it says. */
  pin?: true }

const REP_WORD = (n: number, unit?: 's') => (unit === 's' ? `${n} seconds` : `${n} ${n === 1 ? 'rep' : 'reps'}`);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);

/** The weight he worked at: the middle one of his sets, the heavier of the two in the middle when they are even. One light
 *  first set or one heavy last set does not move it. */
export function workWeight(sets: DoneSet[]): number | null {
  const w = sets.flatMap((s) => (s.w == null ? [] : [s.w])).sort((a, b) => a - b);
  return w.length ? w[Math.floor(w.length / 2)]! : null;
}

/** The weight the next workout starts from. The middle one, except when his own sets say it is wrong (December 26):
 *  he went UP and the heaviest set had as many reps as any lighter one (64, 77, 84, ten each): the lighter ones were not work, it is 84;
 *  he came DOWN because the middle one was too heavy (70 x 9, 63 x 4, 50 x 12, of 12 to 20): it is the heaviest he could do, 50. */
function baseWeight(sets: DoneSet[], lo: number): { w: number | null; climbed: boolean } {
  const mid = workWeight(sets);
  if (mid == null) return { w: null, climbed: false };
  const at = sets.filter((s): s is { w: number; r: number } => s.w != null), top = Math.max(...at.map((s) => s.w));
  const best = Math.max(...at.filter((s) => s.w === top).map((s) => s.r)), under = at.filter((s) => s.w < top);
  if (top > mid && best >= lo && under.every((s) => s.r <= best)) return { w: top, climbed: true };
  const could = at.filter((s) => s.r >= lo).map((s) => s.w);
  if (could.length && at.filter((s) => s.w === mid).length === 1 && !could.some((x) => x >= mid)) return { w: Math.max(...could), climbed: false };
  return { w: mid, climbed: false };
}

/** What `r` reps at `from` are worth at the lighter weight `to`. */
const worth = (r: number, from: number, to: number) => Math.floor(30 * ((from / to) * (1 + r / 30) - 1) + 1e-6);

/** The reps that count for the step, best first and at most as many as the program asks: the sets at the working weight, and
 *  a heavier one for what it is worth there. A heavier set inside the range has passed the top already. */
function judged(rx: Rx, sets: DoneSet[], w: number | null): number[] {
  const hi = rx.reps[1];
  return sets.filter((s) => w == null || (s.w ?? 0) >= w)
    .map((s) => (w == null || w <= 0 || (s.w ?? 0) <= w ? s.r : s.r >= rx.reps[0] ? Math.max(hi, s.r) : rx.unit === 's' ? s.r : Math.max(s.r, Math.min(hi, worth(s.r, s.w!, w)))))
    .sort((a, b) => b - a).slice(0, rx.sets);
}
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);

export function nextTarget(rx: Rx, turns: Turn[], today: string, gear: Gear, known: number[] = []): Target {
  const [lo, hi] = rx.reps;
  const done = turns.map((t) => ({ ...t, sets: t.sets.filter((s) => s.r > 0) })).filter((t) => t.sets.length);
  const last = done[0];
  if (!last) return { w: rx.start.w, r: rx.start.r, move: 'start', why: 'Your starting weight.' };

  const weightOf = (t: Turn) => (rx.kind === 'body' ? null : baseWeight(t.sets, lo).w);
  const w = rx.kind === 'body' ? null : weightOf(last) ?? rx.start.w;
  const reps = judged(rx, last.sets, w);
  const low = reps.length ? reps[reps.length - 1]! : lo;
  const one = rx.unit === 's' ? 5 : 1;
  const less = (x: number, step: typeof down) => (rx.cap != null ? x : step(x, rx.kind, gear, known));
  const inRange = (r: number) => Math.min(hi, Math.max(lo, r));

  const gap = daysBetween(last.date, today);
  if (gap >= 14 && w != null) {
    const l = less(w, lighter);
    if (l === w) return { w, r: inRange(low), move: 'same', why: `${gap} days since the last time, so the same again.` };
    return { w: l, r: inRange(low), move: l < w ? 'down' : 'same', why: `${gap} days since the last time, so it starts a little lighter.` };
  }

  if (reps.length >= rx.sets && low >= hi) {
    const u = w == null || rx.cap != null ? null : up(w, rx.kind, gear, known);
    if (w != null && u != null && u > w) return { w: u, r: lo, move: 'up', why: `You did ${REP_WORD(hi, rx.unit)} in every set, so the weight goes up.` };
    if (w != null && rx.kind === 'pin' && rx.cap == null) return { w, r: hi, move: 'same', pin: true, why: `You did ${REP_WORD(hi, rx.unit)} in every set. Put the pin one lower today and type what it says.` };
    return { w, r: hi, move: 'same', why: w == null ? `You are at the top. Make it harder: see How to.` : `You are at the heaviest one here. Slow the way down.` };
  }

  /* The workouts just before this one at the same weight, newest first. */
  const same = done.slice(0, 3).filter((t, i, all) => all.slice(0, i + 1).every((x) => weightOf(x) === w)).map((t) => judged(rx, t.sets, w));
  if (w != null && low < lo && same.length >= 2 && same[1]!.length && same[1]![same[1]!.length - 1]! < lo && sum(same[0]!) <= sum(same[1]!)) {
    const d = less(w, down);
    if (d > 0 && d < w) return { w: d, r: rx.unit === 's' ? lo : inRange(worth(low, w, d) + 1), move: 'down', why: `Two workouts under ${REP_WORD(lo, rx.unit)} without a gain, so it goes one weight down and builds again.` };
  }
  if (w != null && same.length === 3 && same.every((t) => t.length >= rx.sets) && sum(same[0]!) <= sum(same[1]!) && sum(same[1]!) <= sum(same[2]!)) {
    const l = less(w, lighter);
    if (l < w) return { w: l, r: hi, move: 'down', why: 'Three workouts without a gain: a little lighter, more reps, then up again.' };
  }

  if (w != null && baseWeight(last.sets, lo).climbed && reps.length < rx.sets) return { w, r: inRange(low), move: 'same', why: `You worked up to this one, so now all ${rx.sets} sets at it.` };
  if (low < lo) return { w, r: lo, move: 'same', why: `Same weight. Get every set to ${REP_WORD(lo, rx.unit)} first.` };
  return { w, r: inRange(low + one), move: 'same', why: reps.length < rx.sets && low >= hi ? `Same weight, this time in all ${rx.sets} sets.` : `Your lowest set was ${low}, so this time ${inRange(low + one)}.` };
}

/** A rough one-rep strength number, only ever used to compare him with himself. */
export const strength = (s: DoneSet): number => (s.w ?? 0) * (1 + Math.min(s.r, 12) / 30);
export const bestSet = (sets: DoneSet[]): DoneSet | null => sets.reduce<DoneSet | null>((b, s) => (s.r > 0 && (!b || strength(s) > strength(b) || (strength(s) === strength(b) && s.r > b.r)) ? s : b), null);
