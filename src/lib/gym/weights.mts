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
    case 'pin': return 5;
    default: return 0;
  }
}

const tidy = (n: number) => Math.round(n * 10) / 10;

/** The next weight up. `known` are the weights he has logged on that lift: a stack's pins are not written down
 *  anywhere, so one he has already used beats an invented number. */
export function up(w: number, kind: Kind, gear: Gear, known: number[] = []): number {
  if (kind === 'body') return w;
  if (kind === 'db') return gear.dumbbells.find((d) => d > w) ?? Math.max(w, gear.dumbbells[gear.dumbbells.length - 1] ?? w);
  const step = stepOf(kind, gear);
  if (kind === 'pin') {
    const near = known.filter((k) => k > w && k <= w + step * 2).sort((a, b) => a - b)[0];
    return near ?? tidy(w + step);
  }
  return tidy(w + step);
}

export function down(w: number, kind: Kind, gear: Gear, known: number[] = []): number {
  if (kind === 'body') return w;
  if (kind === 'db') return [...gear.dumbbells].reverse().find((d) => d < w) ?? w;
  const step = stepOf(kind, gear);
  if (kind === 'pin') {
    const near = known.filter((k) => k < w && k >= w - step * 2).sort((a, b) => b - a)[0];
    return near ?? Math.max(0, tidy(w - step));
  }
  return Math.max(kind === 'bar' ? gear.bar : 0, tidy(w - step));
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
  /* Nobody loads 2.5 kg plates to warm up: down to the nearest 5 a side. */
  const whole = kind === 'side' ? 5 : 10, step = stepOf(kind, gear) || 5;
  const round = (x: number) => (kind === 'pin' ? tidy(Math.round(x / step) * step) : Math.max(kind === 'bar' ? gear.bar : 0, Math.floor(x / whole) * whole));
  const sets = kind === 'bar'
    ? [{ w: gear.bar, r: 10 }, { w: round(w * 0.5), r: 6 }, { w: round(w * 0.75), r: 3 }]
    : [{ w: round(w * 0.5), r: 10 }, { w: round(w * 0.75), r: 4 }];
  const seen = new Set<number>();
  const list = sets.filter((s) => s.w > 0 && s.w < w && !seen.has(s.w) && seen.add(s.w));
  const load = (x: number) => (kind === 'bar' && x === gear.bar ? 'the empty bar' : platesText(x, kind, gear)?.replace('the bar and ', '') ?? `${x} kg`);
  return list.length ? list.map((s, i) => `${s.r}${i ? '' : ' reps'} with ${load(s.w)}`).join(', ') : null;
}
