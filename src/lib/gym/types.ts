import type { Kind } from './weights.mts';
import type { Rx, Target, Turn } from './next.mts';
import type { DayKey } from './rotation.mts';

/* ---- content/gym/program.json, as it is on disk. Its checks are content/gym/validate.mjs. ---- */

export type Basis = 'research' | 'your log' | 'common practice';
export interface Start { w: number | null; r: number; from?: string }
export interface FileBackup { id: string; name: string; start: Start; how: string; load?: 'body'; reps?: [number, number] }
export interface FileLift {
  id: string; name: string; sets: number; reps: [number, number];
  start: Start; basis: Basis; why: string; how: string; backup: FileBackup;
  /** 'body': no weight on it. */
  load?: 'body';
  /** 's': the number is seconds. */
  unit?: 's';
  /** The one weight there is for this lift: only the reps or the seconds move. */
  cap?: number;
}
export interface FileDay { title: string; blocks: { place: string; rest: number; /** Why this stop is one lift and not a pair. */ alone?: string; exercises: FileLift[] }[] }
export interface Program {
  name: string; start: string; end: string; countFrom: string;
  tests: string[];
  days: Record<DayKey, FileDay>;
  rules: { title: string; text: string }[];
  sources: { claim: string; limit: string; name: string; url: string }[];
}

/* ---- what the page gets: the same program with today's numbers in it (plan.ts). ---- */

export interface Lift {
  id: string; name: string; kind: Kind;
  /** 'kg', 'kg each', 'kg a side', or nothing for a lift with no weight. */
  unit: string;
  seconds?: boolean; perSide?: boolean;
  /** The machine it takes up (heldBy), when it takes one. */
  held?: string | null;
  /** What else it answers to in the search. */
  words?: string[];
  /** The parts of the body it is listed under: by its main muscles, never by its name. */
  parts?: string[];
  /** The movement it is: another lift with the same one can stand in for it. */
  move?: string;
  how: string;
  reps: [number, number];
  target: Target;
  /** Newest first, at most three. */
  turns: Turn[];
  /** Every weight he has used on it here, for the pins nobody wrote down. */
  known: number[];
}
/** `note`: why the numbers were changed for this once, after his last workout. `rx`: what the next weight is worked out from,
 *  so the summary after Finish and the next day's page cannot disagree. */
export interface PlanLift extends Lift { sets: number; why: string; backup: Lift; note?: string; rx: Rx }
export interface PlanBlock { place: string; rest: number; lifts: PlanLift[] }
export interface PlanDay { key: DayKey; title: string; blocks: PlanBlock[] }

/** One saved set of today, as the page starts with it. */
export interface SavedSet {
  exerciseId: string; name: string; idx: number; w: number | null; r: number | null; done: boolean;
  swappedFrom: string | null; day: string | null; at: number;
}
