/* THE PROGRAM WITH TODAY'S NUMBERS IN IT: content/gym/program.json, plus what he did, gives what the page shows.
 * Pure, so the whole page can be checked without a database (plan.test.ts). */
import { nextTarget, workWeight, type Rx, type Target, type Turn } from './next.mts';
import { heldBy, kindOf, type Gear, type Kind, unitText } from './weights.mts';
import type { DayKey } from './rotation.mts';
import type { FileBackup, FileLift, Lift, PlanDay, PlanLift, Program } from './types';

interface Variant { id: string; name: string; implement?: string; station?: string | null; loadable?: boolean; timed?: boolean; doseUnit?: string; aliases?: string[]; cue?: string }
export interface Catalogue { movements: Record<string, { variants: Variant[]; primary?: string[] }> }

/** The parts of the body he can tap instead of typing, and what each muscle of the catalogue is called out loud. */
export const PARTS = ['Chest', 'Back', 'Shoulders', 'Arms', 'Legs', 'Glutes', 'Abs'] as const;
const SAID: Record<string, string> = {
  quads: 'legs quads thighs', hamstrings: 'legs hamstrings', glutes: 'glutes butt', adductors: 'legs adductors inner thighs', calves: 'legs calf', erectors: 'lower back', abs: 'abs core stomach', lats: 'back lats', 'upper-back': 'upper back',
  'rear-delts': 'shoulders rear delts', 'side-delts': 'shoulders side delts', 'front-delts': 'shoulders front delts', chest: 'chest pecs', biceps: 'arms biceps', triceps: 'arms triceps', grip: 'forearms grip',
};
export interface Equipment {
  since: string;
  /** Workouts at another gym: nothing about this gym's machines is read from them. */
  elsewhere: string[];
  barbell: { bar: number; plates: number[] };
  portable: { dumbbells: { ladder: number[] } };
  zones: Record<string, { stations?: Record<string, { name: string }> }>;
}
/** The catalogue's names, the way the program says them: "DB Lateral Raise" is a dumbbell lateral raise. */
export function sayName(name: string): string {
  const s = name.replace(/ \((plate-loaded(, )?)?(kg a side)?\)/i, ' (plates)').replace(/^BB /, 'Barbell ').replace(/^DB /, 'Dumbbell ').replace(/^KB /, 'Kettlebell ')
    .replace(/\bDB\b/g, 'Dumbbell').replace(/\bBB\b/g, 'Barbell').replace(/\bRDL\b/g, 'Romanian Deadlift')
    .split(' ').map((w, i) => (i === 0 ? w.replace(/-([A-Z])(?=[a-z])/g, (_, c: string) => '-' + c.toLowerCase()) : /^\(?(EZ|TRX|SA)\b/.test(w) ? w : w.replace(/romanian/i, 'Romanian').replace(/^(?!Romanian)(\(?)([A-Z])/, (_, p: string, c: string) => p + c.toLowerCase()).replace(/-([A-Z])/g, (_, c: string) => '-' + c.toLowerCase()))).join(' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** One change for the next time only, from the review after a workout. */
export interface Adjust { id: string; w?: number | null; r?: number; why: string }

/** The number counts one leg or one arm. */
const PER_SIDE = new Set(['single-leg-rdl', 'b-stance-rdl', 'kb-single-leg-rdl', 'db-step-up', 'lateral-step-up', 'bulgarian-split-squat', 'reverse-lunge', 'walking-lunge', 'smith-split-squat',
  'cossack-squat', 'db-lateral-lunge', 'single-leg-leg-press', 'single-leg-calf-raise', 'cable-hip-abduction', 'db-single-arm-row', 'half-kneeling-sa-press', 'kb-lateral-raise', 'plank-shoulder-taps', 'dead-bug',
  'side-plank', 'cable-pallof', 'band-pallof', 'half-kneeling-pallof', 'concentration-curl', 'copenhagen-plank', 'side-plank-leg-lift']);

export const gearOf = (e: Equipment): Gear => ({ bar: e.barbell.bar, plates: e.barbell.plates, dumbbells: e.portable.dumbbells.ladder });

export interface Inputs {
  program: Program; catalogue: Catalogue; equipment: Equipment;
  turns: Map<string, Turn[]>; known: Map<string, number[]>;
  reviews: { date: string; adjust: Adjust[] }[];
  /** The date the sets are written under. */
  date: string;
}

export function buildPlan({ program, catalogue, equipment, turns, known, reviews, date }: Inputs): { days: Record<DayKey, PlanDay>; others: Lift[]; gear: Gear } {
  const gear = gearOf(equipment);
  const stations: Record<string, { name: string }> = Object.assign({}, ...Object.values(equipment.zones).map((z) => z.stations ?? {}));
  const variants = new Map<string, Variant>();
  for (const m of Object.values(catalogue.movements)) for (const v of m.variants) if (!variants.has(v.id)) variants.set(v.id, v);

  /* One machine with two ids has one stack: the 63 he used with the legs in is there with the legs out (December 29). */
  const knownOf = (id: string): number[] => {
    const v = variants.get(id), at = v && heldBy(v);
    if (!at || v.station == null) return known.get(id) ?? [];
    const twins = [...variants.values()].filter((x) => heldBy(x) === at);
    if (twins.every((x) => x.station === v.station)) return known.get(id) ?? [];
    return [...new Set(twins.flatMap((x) => known.get(x.id) ?? []))];
  };

  /* What a lift answers to in the search besides its name: the catalogue's name, its muscles, its equipment. */
  const words = new Map<string, string[]>(), parts = new Map<string, string[]>(), move = new Map<string, string>();
  for (const [id, m] of Object.entries(catalogue.movements)) for (const v of m.variants) if (!words.has(v.id)) {
    move.set(v.id, id);
    parts.set(v.id, PARTS.filter((x) => (m.primary ?? []).some((p) => SAID[p]?.split(' ').includes(x.toLowerCase()))));
    words.set(v.id, [v.name, v.implement ?? '', ...(m.primary ?? []).map((x) => SAID[x] ?? x), ...(id === 'push-vertical' ? ['overhead shoulder press'] : []), ...(v.station ? [stations[v.station]?.name.replace(/[,(].*/, '') ?? ''] : [])]);
  }

  const kind = (id: string, load?: 'body'): Kind => (load === 'body' ? 'body' : variants.has(id) ? kindOf(variants.get(id)!, stations) : 'pin');
  /* A lift of the program starts from its own start weight; only what he did since the program was written moves it. */
  const mine = (id: string, from: string) => (turns.get(id) ?? []).filter((t) => t.date >= from).slice(0, 3);
  /* The newest note about a lift counts until he does that lift again. */
  const adjustOf = (id: string, list: Turn[]): Adjust | undefined => {
    const r = reviews.find((x) => x.adjust.some((a) => a.id === id));
    return r && !list.some((t) => t.date > r.date) ? r.adjust.find((a) => a.id === id) : undefined;
  };

  const lift = (f: FileLift | FileBackup, sets: number, reps: [number, number], { seconds, cap }: { seconds?: boolean; cap?: number }): Lift & { note?: string; rx: Rx } => {
    const k = kind(f.id, f.load), list = mine(f.id, program.countFrom), kn = knownOf(f.id);
    const rx: Rx = { sets, reps, kind: k, unit: seconds ? 's' : undefined, start: f.start, cap };
    let target: Target = nextTarget(rx, list, date, gear, kn);
    const a = adjustOf(f.id, list);
    if (a) {
      const w = a.w !== undefined && k !== 'body' ? a.w : target.w, before = list[0] ? workWeight(list[0].sets) : null;
      target = { w, r: a.r ?? target.r, why: a.why, move: w == null || before == null || w === before ? 'same' : w > before ? 'up' : 'down' };
    }
    return { id: f.id, name: f.name, held: variants.has(f.id) ? heldBy(variants.get(f.id)!) : null, kind: k, unit: unitText(f.id, k), ...(seconds ? { seconds } : {}), ...(PER_SIDE.has(f.id) ? { perSide: true } : {}), how: f.how, reps, target, turns: list, known: kn, rx, ...(a ? { note: a.why } : {}) };
  };

  const days = Object.fromEntries(Object.entries(program.days).map(([key, d]) => [key, {
    key, title: d.title,
    blocks: d.blocks.map((b) => ({
      place: b.place, rest: b.rest,
      lifts: b.exercises.map((e): PlanLift => ({
        ...lift(e, e.sets, e.reps, { seconds: e.unit === 's', cap: e.cap }),
        sets: e.sets, why: e.why,
        backup: lift(e.backup, e.sets, e.backup.reps ?? e.reps, {}),
      })),
    })),
  }])) as Record<DayKey, PlanDay>;

  /* Everything else the gym can do, for "something else" and "add a lift". The weight is his last one, the same rule. */
  const named = new Map<string, { name: string; how: string }>();
  for (const d of Object.values(program.days)) for (const b of d.blocks) for (const e of b.exercises) for (const x of [e.backup, e]) named.set(x.id, { name: x.name, how: x.how });
  const others = [...variants.values()].map((v): Lift => {
    const k = kindOf(v, stations), seconds = v.timed === true || v.doseUnit === 'carry';
    const list = (turns.get(v.id) ?? []).slice(0, 3), kn = knownOf(v.id);
    /* From what he really did: 5, 4 and 4 last time is asked as 5, not as the 8 of a range nobody gave him. */
    const low = Math.min(...(list[0]?.sets.map((s) => s.r) ?? [99]));
    const reps: [number, number] = seconds ? [Math.min(30, low), 60] : [Math.min(8, low), 12];
    const n = named.get(v.id);
    return {
      id: v.id, name: n?.name ?? sayName(v.name), held: heldBy(v), kind: k, unit: unitText(v.id, k),
      ...(seconds ? { seconds } : {}), ...(PER_SIDE.has(v.id) ? { perSide: true } : {}), how: n?.how ?? '', reps, words: words.get(v.id), parts: parts.get(v.id), move: move.get(v.id),
      target: nextTarget({ sets: 3, reps, kind: k, unit: seconds ? 's' : undefined, start: { w: null, r: seconds ? 40 : 10 } }, list, date, gear, kn),
      turns: list, known: kn,
    };
  });
  return { days, others, gear };
}

/** Under this many sets a workout does not count, and the same one comes again. */
export const COUNTS_FROM = 8;
