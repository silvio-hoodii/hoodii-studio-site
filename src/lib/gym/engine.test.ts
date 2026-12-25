/* node --experimental-strip-types src/lib/gym/engine.test.ts
 *
 * The rules on /gym/program, run: the next weight, the next workout, the plates, and finding a lift by typing.
 * The numbers are his own from November and December 2026 wherever one fits. */
import { readFileSync } from 'node:fs';
import { nextTarget, workWeight, type Rx, type Turn } from './next.mts';
import { dayAfter, mondays, weekOf, weekdays, weeks } from './rotation.mts';
import { down, kindOf, lighter, platesText, unitText, up, warmupText, type Gear } from './weights.mts';
import { searchLifts, type Entry } from './search.mts';

const read = (f: string) => JSON.parse(readFileSync(new URL(`../../../content/gym/${f}`, import.meta.url), 'utf8'));
const eqp = read('equipment.json'), cat = read('movements.json'), prog = read('program.json');
const gear: Gear = { bar: eqp.barbell.bar, plates: eqp.barbell.plates, dumbbells: eqp.portable.dumbbells.ladder };

let failed = 0, n = 0;
function eq(name: string, got: unknown, want: unknown) {
  n++;
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { failed++; console.log(`FAIL ${name}\n  got  ${g}\n  want ${w}`); }
}
const ok = (name: string, v: boolean) => eq(name, v, true);

/* ---- the next weight ---- */
const T = '2027-01-11';
const turn = (date: string, ...s: [number | null, number][]): Turn => ({ date, sets: s.map(([w, r]) => ({ w, r })) });
const squat: Rx = { sets: 3, reps: [6, 10], kind: 'bar', start: { w: 80, r: 7 } };
const curl: Rx = { sets: 3, reps: [8, 12], kind: 'db', start: { w: 20, r: 10 } };
const push: Rx = { sets: 3, reps: [10, 20], kind: 'body', start: { w: null, r: 15 } };
const carry: Rx = { sets: 3, reps: [40, 60], kind: 'side', unit: 's', start: { w: 20, r: 40 } };
const go = (rx: Rx, turns: Turn[], today = T, known: number[] = []) => { const t = nextTarget(rx, turns, today, gear, known); return [t.w, t.r, t.move]; };

eq('nothing logged: the start weight', go(squat, []), [80, 7, 'start']);
eq('80 x 8 7 6: same weight, lowest set plus one', go(squat, [turn('2027-01-07', [80, 8], [80, 7], [80, 6])]), [80, 7, 'same']);
eq('all three at the top: next weight, bottom of the range', go(squat, [turn('2027-01-07', [80, 10], [80, 10], [80, 10])]), [85, 6, 'up']);
eq('two of three at the top is not enough', go(squat, [turn('2027-01-07', [80, 10], [80, 10], [80, 9])]), [80, 10, 'same']);
eq('two sets only, both at the top: all three first', go(squat, [turn('2027-01-07', [80, 10], [80, 10])]), [80, 10, 'same']);
eq('more than the top still goes up', go(curl, [turn('2027-01-07', [20, 14], [20, 12], [20, 12])]), [22, 8, 'up']);
eq('dumbbells follow the rack: 10 then 12', go({ ...curl, reps: [12, 20] }, [turn('2027-01-07', [10, 20], [10, 20], [10, 20])]), [12, 12, 'up']);
eq('he went heavier than asked: it follows him', go(squat, [turn('2027-01-07', [90, 6], [90, 6], [90, 6])]), [90, 7, 'same']);
eq('one heavy last set does not move the working weight', go(squat, [turn('2027-01-07', [80, 9], [80, 9], [100, 5])]), [80, 6, 'same']);
eq('under the bottom of the range: same weight, reach the bottom', go(squat, [turn('2027-01-07', [85, 5], [85, 5], [85, 4])]), [85, 6, 'same']);
eq('under it for one workout does not drop the weight', go(squat, [turn('2027-01-07', [85, 5], [85, 5], [85, 4]), turn('2027-01-05', [80, 10], [80, 10], [80, 10])]), [85, 6, 'same']);
eq('three workouts without a gain: lighter', go(squat, [turn('2027-01-10', [80, 7], [80, 7], [80, 7]), turn('2027-01-07', [80, 7], [80, 7], [80, 7]), turn('2027-01-05', [80, 7], [80, 7], [80, 7])]), [70, 10, 'down']);
eq('three workouts with a gain in the middle: carry on', go(squat, [turn('2027-01-10', [80, 8], [80, 7], [80, 7]), turn('2027-01-07', [80, 7], [80, 7], [80, 7]), turn('2027-01-05', [80, 7], [80, 7], [80, 7])]), [80, 8, 'same']);
eq('two weeks away: lighter', go(squat, [turn('2026-12-24', [80, 8], [80, 7], [80, 6])]), [70, 6, 'down']);
eq('thirteen days is not two weeks', go(squat, [turn('2026-12-29', [80, 8], [80, 7], [80, 6])]), [80, 7, 'same']);
eq('no weight: one more rep', go(push, [turn('2027-01-07', [null, 15], [null, 14], [null, 12])]), [null, 13, 'same']);
eq('no weight at the top: stays', go(push, [turn('2027-01-07', [null, 20], [null, 20], [null, 20])]), [null, 20, 'same']);
eq('seconds climb in fives', go(carry, [turn('2027-01-07', [20, 40], [20, 40], [20, 40])]), [20, 45, 'same']);
eq('seconds at the top: a small plate more', go(carry, [turn('2027-01-07', [20, 60], [20, 60], [20, 60])]), [22.5, 40, 'up']);
eq('a set with no reps is not a set', go(squat, [turn('2027-01-07', [80, 0])]), [80, 7, 'start']);
eq('the heaviest dumbbells: stays', go(curl, [turn('2027-01-07', [36, 12], [36, 12], [36, 12])]), [36, 12, 'same']);
eq('a pin he has used before beats an invented one', go({ ...curl, kind: 'pin' }, [turn('2027-01-07', [93, 12], [93, 12], [93, 12])], T, [93, 100]), [100, 8, 'up']);
eq('a tie goes to the heavier weight', workWeight([{ w: 80, r: 8 }, { w: 90, r: 6 }]), 90);
/* It must never ask for less than he did, nor outside the range, whatever he did. */
for (const rx of [squat, curl, push, carry]) for (let a = 1; a <= 70; a += 3) for (let b = 1; b <= 70; b += 7) {
  const w = rx.kind === 'body' ? null : 20;
  const t = nextTarget(rx, [turn('2027-01-07', [w, a], [w, b], [w, a])], T, gear);
  if (t.r < rx.reps[0] || t.r > rx.reps[1] || (t.w ?? 0) < (w ?? 0)) { failed++; console.log('FAIL out of range', rx, a, b, t); }
}

/* ---- weights that exist ---- */
eq('bar up by the smallest pair', up(80, 'bar', gear), 85);
eq('a side up by the smallest plate', up(40, 'side', gear), 42.5);
eq('never under the empty bar', down(20, 'bar', gear), 20);
eq('a tenth lighter on dumbbells', lighter(30, 'db', gear), 26);
eq('plates for 80', platesText(80, 'bar', gear), '20 + 10 on each side');
eq('plates for 85', platesText(85, 'bar', gear), '20 + 10 + 2.5 on each side');
eq('plates for 140 on the leg press', platesText(140, 'total', gear), '3 × 20 + 10 on each side');
eq('plates for 70 a side', platesText(70, 'side', gear), '3 × 20 + 10 on each side');
eq('the empty bar', platesText(20, 'bar', gear), 'just the bar');
eq('no plates on a stack', platesText(54, 'pin', gear), null);
eq('warm-up for 80', warmupText(80, 'bar', gear), '20 × 10, 40 × 6, 60 × 3');
eq('one dumbbell or two', [unitText('heavy-goblet-squat', 'db'), unitText('bicep-curl', 'db')], ['kg', 'kg each']);

/* ---- which workout ---- */
eq('after squat comes deadlift', dayAfter('w1'), 'w2');
eq('after hip thrust, squat again', dayAfter('w3'), 'w1');
eq('after the old plan: the first one', dayAfter('lo1'), 'w1');
eq('nothing yet: the first one', dayAfter(null), 'w1');
eq('the 12 weeks', [weeks(prog.start, prog.end), mondays(prog.start, prog.end).length, weekOf('2026-12-28', prog.start, prog.end), weekOf('2027-01-04', prog.start, prog.end), weekOf('2027-01-10', prog.start, prog.end), weekOf('2027-01-11', prog.start, prog.end), weekOf('2027-03-26', prog.start, prog.end), weekOf('2027-03-27', prog.start, prog.end)], [12, 12, 0, 1, 1, 2, 12, 13]);
eq('Mondays to Fridays', weekdays('2027-01-04'), ['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08']);
eq('it starts on a Monday', new Date(`${prog.start}T12:00:00Z`).getUTCDay(), 1);

/* ---- the program itself: every weight in it can be loaded, and going up from it is possible ---- */
const V = new Map<string, { id: string; name: string; station?: string | null; zone?: string }>();
for (const m of Object.values(cat.movements) as { variants: { id: string; name: string }[] }[]) for (const v of m.variants) if (!V.has(v.id)) V.set(v.id, v);
const stations = Object.assign({}, ...Object.values(eqp.zones).map((z) => (z as { stations?: object }).stations ?? {}));
const loadable = (w: number, kind: string) => (kind === 'db' ? gear.dumbbells.includes(w) : ['bar', 'side', 'total'].includes(kind) ? platesText(w, kind as never, gear) != null : w > 0);
for (const [k, d] of Object.entries(prog.days) as [string, { blocks: { exercises: { id: string; reps: [number, number]; load?: string; start: { w: number | null; r: number }; backup: { id: string; load?: string; start: { w: number | null } } }[] }[] }][]) {
  for (const b of d.blocks) for (const e of b.exercises) {
    const kind = e.load === 'body' ? 'body' : kindOf(V.get(e.id)!, stations);
    if (kind !== 'body') {
      ok(`${k} ${e.id}: ${e.start.w} kg can be loaded`, e.start.w != null && loadable(e.start.w, kind));
      const top = e.start.w! * (1 + e.reps[1] / 30), next = up(e.start.w!, kind, gear) * (1 + e.reps[0] / 30);
      ok(`${k} ${e.id}: the top of the range earns the next weight`, top >= next * 0.97);
    }
    const bk = e.backup.load === 'body' ? 'body' : kindOf(V.get(e.backup.id)!, stations);
    if (bk !== 'body' && e.backup.start.w != null) ok(`${k} backup ${e.backup.id} can be loaded`, loadable(e.backup.start.w, bk));
  }
}

/* ---- finding a lift by typing, with his own words ---- */
const index: Entry[] = [...V.values()].map((v) => ({ id: v.id, name: v.name }));
const first = (q: string, k = 3) => searchLifts(q, index).slice(0, k).map((e) => e.id);
for (const [q, id] of [['tricpe push', 'tricep-pushdown'], ['ches supported row', 'chest-supported-row'], ['rdl', 'romanian-deadlift'], ['goblet', 'heavy-goblet-squat'], ['db fly', 'db-fly'],
  ['lat pull', 'lat-pulldown'], ['hip thr', 'machine-hip-thrust'], ['seated over head', 'db-seated-ohp'], ['leg ext', 'leg-extension'], ['farmers carry', 'farmer-carry'], ['dip', 'dip'], ['pull up', 'pullup'], ['ez curl', 'bb-curl'], ['sumo', 'sumo-goblet-squat'], ['hammer', 'db-hammer-curl']] as const) {
  ok(`typing "${q}" finds ${id} (got ${first(q).join(', ')})`, searchLifts(q, index, () => 0, 8).some((e) => e.id === id));
}
eq('nonsense finds nothing', first('zzzz'), []);

console.log(failed ? `${failed} of ${n} FAILED` : `${n} checks passed`);
process.exit(failed ? 1 : 0);
