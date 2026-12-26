/* TODAY'S WORKOUT AS IT STANDS: which set is done, with which lift, and which one is next. Pure (session.test.ts).
 *
 * A PLACE IN THE PLAN KEEPS ITS SETS WHATEVER HE DID THEM WITH. Set 1 on the bar and sets 2 and 3 on the machine,
 * because somebody took the bar, are three sets of the same place, and all three stay on the screen. */
import type { Lift, PlanDay, PlanLift, SavedSet } from './types';
import type { DoneSet } from './next.mts';

/** One set as he left it. `ex` is the lift he actually did, `n` the number it is saved under (see numberOf). */
export interface Mark { ex: string; name: string; w: number | null; r: number | null; done: boolean; at: number; n?: number }
export type Row = (Mark | null)[];
/** Plan places by the planned lift's id, then lifts he added by their own id. */
export interface DayState { rows: Record<string, Row>; extras: Record<string, Row> }

export const isDone = (m: Mark | null | undefined): m is Mark => !!m && m.done && (m.r ?? 0) > 0;
export const doneIn = (row: Row | undefined): Mark[] => (row ?? []).filter(isDone);
export const lifts = (day: PlanDay): PlanLift[] => day.blocks.flatMap((b) => b.lifts);

/* ONE LIFT IN TWO PLACES ON ONE DAY. The database holds one row for a date, a lift and a number. A set on the hack squat
 * while the rack was taken, then the hack squat again at the end, was the same row twice, and the first set was gone. So
 * the second place he does a lift in is numbered from 11, the third from 21, and the place in the row is read back from it. */
export const posOf = (n: number): number => ((n - 1) % 10) + 1;
export function numberOf(s: DayState, place: string, extra: boolean, idx: number, ex: string): number {
  const mine = extra ? 'extras' : 'rows', cur = s[mine][place]?.[idx - 1];
  if (isDone(cur) && cur.ex === ex) return cur.n ?? idx;
  const used = new Set<number>();
  for (const side of ['rows', 'extras'] as const) for (const row of Object.values(s[side])) row.forEach((m, i) => { if (isDone(m) && m.ex === ex) used.add(m.n ?? i + 1); });
  let n = idx;
  while (used.has(n)) n += 10;
  return n;
}
/** Every set of one lift today, wherever he did it: what the next page will count. */
export const setsOf = (s: DayState, ex: string): DoneSet[] => [...Object.values(s.rows), ...Object.values(s.extras)].flat()
  .filter((m): m is Mark => isDone(m) && m.ex === ex).sort((a, b) => (a.n ?? 0) - (b.n ?? 0)).map((m) => ({ w: m.w, r: m.r! }));

const put = (rows: Record<string, Row>, key: string, idx: number, m: Mark) => {
  const row = [...(rows[key] ?? [])];
  while (row.length < idx) row.push(null);
  const cur = row[idx - 1];
  /* Two lifts on one place's set (he swapped after an undo): the one done, then the later one. */
  if (cur && (Number(isDone(cur)) > Number(isDone(m)) || (isDone(cur) === isDone(m) && cur.at > m.at))) return;
  row[idx - 1] = m;
  rows[key] = row;
};

/** From what the server has for this date. */
export function fromSaved(day: PlanDay, saved: SavedSet[]): DayState {
  const slots = new Set(lifts(day).map((l) => l.id));
  const out: DayState = { rows: {}, extras: {} };
  for (const s of saved) {
    const m: Mark = { ex: s.exerciseId, name: s.name, w: s.w, r: s.r, done: s.done || (s.r ?? 0) > 0, at: s.at, n: s.idx };
    const slot = s.swappedFrom && slots.has(s.swappedFrom) ? s.swappedFrom : slots.has(s.exerciseId) ? s.exerciseId : null;
    if (slot) put(out.rows, slot, posOf(s.idx), m);
    else if (isDone(m)) put(out.extras, s.exerciseId, posOf(s.idx), m);
  }
  return out;
}

/** The page's own copy and the server's, set by set: the later tap wins. A page opened again from the phone's memory
 *  starts with old numbers from the server, and what he did since would vanish from the screen. */
export function merge(a: DayState, b: DayState): DayState {
  const one = (x: Record<string, Row>, y: Record<string, Row>) => {
    const out: Record<string, Row> = { ...x };
    for (const [k, row] of Object.entries(y)) {
      const mine = [...(out[k] ?? [])];
      row.forEach((m, i) => { while (mine.length <= i) mine.push(null); if (m && (!mine[i] || m.at > mine[i]!.at)) mine[i] = m; });
      out[k] = mine;
    }
    return out;
  };
  return { rows: one(a.rows, b.rows), extras: one(a.extras, b.extras) };
}

export interface Step { block: number; lift: number; set: number }

/** The next set to do in one stop: a set of the first lift, a set of the second, round by round. */
export function stepIn(day: PlanDay, block: number, rows: Record<string, Row>, skipped: Record<string, boolean>): Step | null {
  const b = day.blocks[block];
  if (!b) return null;
  const rounds = Math.max(...b.lifts.map((l) => l.sets));
  for (let set = 1; set <= rounds; set++) for (let lift = 0; lift < b.lifts.length; lift++) {
    const l = b.lifts[lift]!;
    if (set <= l.sets && !skipped[l.id] && !isDone(rows[l.id]?.[set - 1])) return { block, lift, set };
  }
  return null;
}

/** THE NEXT SET OF THE WORKOUT: the stop he is at, then FORWARD, and round to the ones before it at the end. A lift he walked away
 *  from without a set (`left`: the machine was taken, or he did not feel like it) waits until everything else is done. It went
 *  back to the first unfinished lift until December 26, and one plank he had passed over came back after every lift of the day. */
export function nextStep(day: PlanDay, rows: Record<string, Row>, skipped: Record<string, boolean>, at: number, left: Record<string, boolean> = {}): Step | null {
  const n = day.blocks.length, from = Math.max(0, at);
  const both = { ...skipped }; for (const id in left) if (left[id]) both[id] = true;
  for (const no of [both, skipped]) for (let k = 0; k < n; k++) { const s = stepIn(day, (from + k) % n, rows, no); if (s) return s; }
  return null;
}
/** The stop of his newest set, for when he comes back from a lift he added. */
export function lastBlock(day: PlanDay, rows: Record<string, Row>): number {
  let best = 0, when = -1;
  day.blocks.forEach((b, i) => { for (const l of b.lifts) for (const m of doneIn(rows[l.id])) if (m.at > when) { when = m.at; best = i; } });
  return best;
}

/** THE LIFT AFTER A SET, and whether he rests first. `rows` already hold the set. The pair alternates by itself; `alone` is true
 *  once he has gone from one to the other by hand, and then a lift goes on to its end. (December 26: three hip thrusts in a
 *  row, and the page put the plank between them each time.) Null when nothing is left. */
export function follow(day: PlanDay, rows: Record<string, Row>, skipped: Record<string, boolean>, at: { block: number; lift: number }, alone: boolean, left: Record<string, boolean> = {}): { block: number; lift: number; rest: boolean } | null {
  const pair = day.blocks[at.block]!.lifts, other = 1 - at.lift, n = (i: number) => (pair[i] ? doneIn(rows[pair[i].id]).length : 0);
  const has = (i: number) => !!pair[i] && !skipped[pair[i]!.id] && n(i) < pair[i].sets;
  if (!alone && has(other) && n(other) <= n(at.lift)) return { block: at.block, lift: other, rest: n(other) === n(at.lift) };
  if (has(at.lift)) return { ...at, rest: true };
  if (has(other)) return { block: at.block, lift: other, rest: true };
  const s = nextStep(day, rows, skipped, at.block, left);
  return s ? { block: s.block, lift: s.lift, rest: false } : null;
}

/** Sets of the plan done and asked for, and what he did on top of it: a fourth set, a lift he added. */
export function counts(day: PlanDay, s: DayState): { done: number; planned: number; extra: number } {
  let done = 0, planned = 0, extra = 0;
  for (const l of lifts(day)) {
    const n = doneIn(s.rows[l.id]).length;
    planned += l.sets; done += Math.min(n, l.sets); extra += Math.max(0, n - l.sets);
  }
  for (const r of Object.values(s.extras)) extra += doneIn(r).length;
  return { done, planned, extra };
}

/** The weight on the next set: what he just used on this lift, else what the program asks. */
export function weightNow(lift: Lift, row: Row | undefined, chosen: number | null | undefined): number | null {
  if (lift.kind === 'body') return null;
  if (chosen !== undefined) return chosen;
  const used = doneIn(row).filter((m) => m.ex === lift.id).sort((a, b) => b.at - a.at)[0];
  return used ? used.w : lift.target.w;
}

/** The reps on the next set: what he chose, else what he just did on this lift, else what the program asks. */
export function repsNow(lift: Lift, row: Row | undefined, chosen: number | undefined): number {
  return chosen ?? doneIn(row).filter((m) => m.ex === lift.id).sort((a, b) => b.at - a.at)[0]?.r ?? lift.target.r;
}

export const num = (n: number): string => String(Math.round(n * 10) / 10);

/** "80 × 8, 7, 6", or "80 × 8 · 85 × 6" when the weight moved, or "15, 15, 15" with no weight. */
export function setsText(sets: DoneSet[], seconds = false): string {
  const groups: { w: number | null; r: number[] }[] = [];
  for (const s of sets) {
    const g = groups[groups.length - 1];
    if (g && g.w === s.w) g.r.push(s.r); else groups.push({ w: s.w, r: [s.r] });
  }
  return groups.map((g) => (g.w != null && g.w > 0 ? `${num(g.w)} × ` : '') + g.r.map((r) => (seconds ? `${r} s` : r)).join(', ')).join(' · ');
}

/** A lift's name in the middle of a sentence: "Dumbbell curl" is "dumbbell curl", "EZ bar curl" and "Romanian deadlift" stay. */
export const low = (name: string): string => (/^(?:[A-Z]{2,}|Romanian|Bulgarian|Copenhagen|Pallof|Smith)\b/.test(name) ? name : name.charAt(0).toLowerCase() + name.slice(1));
