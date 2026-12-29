/* WHAT ONE STEP UP OR DOWN IS, for each kind of thing he lifts, and how a weight is said.
 *
 * Pure, and shared by the server (which works out the next weight), the phone (the minus and plus) and the
 * tests, so the number the program asks for is always one he can load. The facts come from
 * content/gym/equipment.json and movements.json through `kindOf`; nothing here is typed twice. */

/** bar: a loaded barbell, total with the bar. fixed: a pre-loaded bar. db: dumbbells. side: plates on ONE side
 *  of a plate machine. total: all the plates on the leg press. pin: a stack or a cable. body: no weight. */
export type Kind = 'bar' | 'fixed' | 'db' | 'side' | 'total' | 'pin' | 'body';

export interface Gear { bar: number; plates: number[]; dumbbells: number[] }

interface Variant { id: string; name: string; implement?: string; zone?: string; station?: string | null; loadable?: boolean; timed?: boolean; doseUnit?: string; aliases?: string[] }
interface Station { name: string }

/** One dumbbell held, not a pair, so the label is "kg" and not "kg each". */
const ONE_DUMBBELL = new Set(['heavy-goblet-squat', 'sumo-goblet-squat', 'single-leg-rdl', 'db-hip-thrust', 'db-single-arm-row',
  'db-pullover', 'concentration-curl', 'suitcase-carry', 'db-overhead-tricep-extension', 'half-kneeling-sa-press', 'cossack-squat', 'kb-lateral-raise', 'b-stance-rdl', 'kb-single-leg-rdl', 'kb-suitcase-hold']);

/* One machine with two ids: "Same machine does abd and adductor" (his note #62, 2026-11-19). */
const SAME: Record<string, string> = { 'hip-adductor': 'hip-abduction' };
/** The machine, rack or bench a lift takes up. A knee raise hangs from the rack he is already at. */
export const heldBy = (v: { id: string; station?: string | null }): string | null => (!v.station || v.id === 'hanging-leg-raise' ? null : SAME[v.station] ?? v.station);
/** Two lifts that need two machines are never a superset: "im not doing that" (2026-12-26). */
export const apart = (a: string | null | undefined, b: string | null | undefined): boolean => !!a && !!b && a !== b;

export function kindOf(v: Variant, stations: Record<string, Station>): Kind {
  if (v.loadable === false || v.implement === 'bodyweight' || v.implement === 'band') return 'body';
  if (v.implement === 'dumbbell' || v.implement === 'kettlebell') return 'db';
  if (/kg a side/i.test(v.name)) return 'side';
  if (/fixed bar/i.test(v.name) || v.implement === 'ezbar') return 'fixed';
  if (v.implement === 'barbell' || v.implement === 'smith') return 'bar';
  if (/plate-loaded/i.test((v.station && stations[v.station]?.name) || '')) return 'total';
  return 'pin';
}

/** The smallest change he can make. */
export function stepOf(kind: Kind, gear: Gear): number {
  const small = Math.min(...gear.plates);
  switch (kind) {
    case 'bar': return small * 2;
    case 'side': return small;
    case 'total': return 10;
    case 'fixed': return 2;
    default: return 0;
  }
}

const tidy = (n: number) => Math.round(n * 10) / 10;

/** THE PINS OF A STACK, LEARNED FROM THE WEIGHTS HE LOGS ON IT (2026-12-26: "you should be able to figure out the pins if I'm
 *  registering the weights"). The stacks here are built in pounds and labelled in kilos: his hip thrust of that day, 57, 64, 77,
 *  84, is 125, 140, 170, 185 lb, so 15 lb a plate, and the pin between is 155 lb, labelled 70. Two weights a plate apart are
 *  enough; two that are not (64 and 77) say nothing yet. A pin he has used keeps the label he typed, and every new weight
 *  narrows it: no number here is ever set by hand. Null while the plate is not known. */
const LB = 0.45359237;
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
export function pinBeside(w: number, dir: 1 | -1, known: number[]): number | null {
  /* A machine whose other side counts in pounds got 125 and 155 beside 36 and 54: only weights of the same size are compared. */
  const all = [...new Set([...known, w])].filter((k) => k > 0 && k >= w * 0.55 && k <= w * 1.8).sort((a, b) => a - b);
  /* And one he used is offered only within half as much again: the plus beside 70 said "to 125", a pound label (December 29). */
  const used = all.filter((k) => (dir > 0 ? k > w && k <= w * 1.5 : k < w)), near = (dir > 0 ? used[0] : used[used.length - 1]) ?? null;
  const step = (xs: number[]) => xs.slice(1).reduce((g, x, i) => gcd(g, x - xs[i]!), 0);
  let next: number | null = null;
  if (all.length > 1) {
    const kg = all.every((k) => k % 5 === 0) ? step(all) : 0;
    const lb = all.map((k) => Math.round(k / LB / 5) * 5);
    if (kg === 5 || kg === 10) next = w + dir * kg;
    else if (all.every((k, i) => Math.abs(k - lb[i]! * LB) <= 0.6)) {
      const plate = step(lb);
      if (plate === 10 || plate === 15 || plate === 20) next = Math.round((lb[all.indexOf(w)]! + dir * plate) * LB);
    }
  }
  if (next != null && next <= 0) next = null;
  if (near == null || next == null) return near ?? next;
  /* His own label for that same pin (63 where the sum says 64). */
  return Math.abs(near - next) <= 1 || (dir > 0 ? near < next : near > next) ? near : next;
}

/** The next weight up. `known` are the weights he has logged on that lift. A STACK'S PINS ARE WRITTEN DOWN NOWHERE, SO THEY ARE
 *  NEVER ADDED UP: until 2026-12-26 this added 5, and offered 62 and 67 on a machine whose pins say 57, 64, 77, 84. The pin
 *  learned from his log, or the same weight back while nobody knows. */
export function up(w: number, kind: Kind, gear: Gear, known: number[] = []): number {
  if (kind === 'body') return w;
  if (kind === 'db') return gear.dumbbells.find((d) => d > w) ?? Math.max(w, gear.dumbbells[gear.dumbbells.length - 1] ?? w);
  const step = stepOf(kind, gear);
  if (kind === 'pin') {
    const p = pinBeside(w, 1, known);
    return p != null && p <= w * 1.2 ? p : w;
  }
  return tidy(w + step);
}

export function down(w: number, kind: Kind, gear: Gear, known: number[] = []): number {
  if (kind === 'body') return w;
  if (kind === 'db') return [...gear.dumbbells].reverse().find((d) => d < w) ?? w;
  const step = stepOf(kind, gear);
  if (kind === 'pin') {
    const p = pinBeside(w, -1, known);
    return p != null && p >= w * 0.8 ? p : w;
  }
  return Math.max(kind === 'bar' ? gear.bar : 0, tidy(w - step));
}

/** What the two buttons beside a weight say: the weight below and the one above, or null where nobody knows it. */
export function beside(w: number | null, kind: Kind, gear: Gear, known: number[] = []): [number | null, number | null] {
  if (w == null || kind === 'body') return [null, null];
  if (kind === 'pin') return [pinBeside(w, -1, known), pinBeside(w, 1, known)];
  const d = down(w, kind, gear), u = up(w, kind, gear);
  return [d < w && d > 0 ? d : null, u > w ? u : null];
}

/** About a tenth lighter, on a weight that exists, and always lighter unless nothing lighter does. */
export function lighter(w: number, kind: Kind, gear: Gear, known: number[] = []): number {
  let v = w;
  for (let i = 0; i < 12 && v > w * 0.9 + 0.01; i++) {
    const d = down(v, kind, gear, known);
    if (d >= v) break;
    v = d;
  }
  return v;
}

/** "the bar and 20 + 10 on each side", "just the bar", or null where there are no plates to work out. */
export function platesText(w: number | null, kind: Kind, gear: Gear): string | null {
  if (w == null) return null;
  const perSide = kind === 'bar' ? (w - gear.bar) / 2 : kind === 'side' ? w : kind === 'total' ? w / 2 : null;
  if (perSide == null || perSide < 0) return null;
  if (perSide === 0) return kind === 'bar' ? 'just the bar' : null;
  let left = perSide;
  const out: string[] = [];
  for (const p of [...gear.plates].sort((a, b) => b - a)) {
    const n = Math.floor((left + 1e-6) / p);
    if (n > 0) out.push(n > 1 ? `${n} × ${p}` : `${p}`);
    left -= n * p;
  }
  if (left > 0.01) return null;
  return `${kind === 'bar' ? 'the bar and ' : ''}${out.join(' + ')} on each side`;
}

export function unitText(id: string, kind: Kind): string {
  if (kind === 'db') return ONE_DUMBBELL.has(id) ? 'kg' : 'kg each';
  if (kind === 'side') return 'kg a side';
  return kind === 'body' ? '' : 'kg';
}

/** The easy sets before the first heavy lift of the day, in plates where there are plates ("10 reps with the empty bar, 6 with 10 on
 *  each side"): he loads plates, not totals. Null when there is nothing to warm up with. */
export function warmupText(w: number | null, kind: Kind, gear: Gear): string | null {
  if (w == null || w <= 0 || kind === 'body' || kind === 'db') return null;
  if (kind === 'pin') return '10 reps with about half the weight, 4 with about three quarters';
  /* Nobody loads 2.5 kg plates to warm up: down to the nearest 5 a side. */
  const whole = kind === 'side' ? 5 : 10;
  const round = (x: number) => Math.max(kind === 'bar' ? gear.bar : 0, Math.floor(x / whole) * whole);
  const sets = kind === 'bar'
    ? [{ w: gear.bar, r: 10 }, { w: round(w * 0.5), r: 6 }, { w: round(w * 0.75), r: 3 }]
    : [{ w: round(w * 0.5), r: 10 }, { w: round(w * 0.75), r: 4 }];
  const seen = new Set<number>();
  const list = sets.filter((s) => s.w > 0 && s.w < w && !seen.has(s.w) && seen.add(s.w));
  const load = (x: number) => (kind === 'bar' && x === gear.bar ? 'the empty bar' : platesText(x, kind, gear)?.replace('the bar and ', '') ?? `${x} kg`);
  return list.length ? list.map((s, i) => `${s.r}${i ? '' : ' reps'} with ${load(s.w)}`).join(', ') : null;
}
