/* Today's workout and the plan it is built from, on the real program file. Run:
 *   node --experimental-strip-types src/lib/gym/session.test.ts */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { searchLifts } from './search.mts';
import { buildPlan, PARTS, sayName, type Adjust, type Catalogue, type Equipment } from './plan.mts';
import type { Turn } from './next.mts';
import { counts, doneIn, follow, fromSaved, lastBlock, lifts, merge, nextStep, numberOf, posOf, repsNow, setsOf, setsText, stepIn, weightNow, type DayState, type Mark } from './session.mts';
import type { PlanLift, Program, SavedSet } from './types.ts';
import { beside } from './weights.mts';

const read = <T,>(f: string): T => JSON.parse(readFileSync(new URL(`../../../content/gym/${f}`, import.meta.url), 'utf8')) as T;
const program = read<Program>('program.json'), catalogue = read<Catalogue>('movements.json'), equipment = read<Equipment>('equipment.json');
let n = 0;
const ok = (name: string, f: () => void) => { try { f(); n++; } catch (e) { console.error(`FAIL  ${name}\n${(e as Error).message}`); process.exitCode = 1; } };
const plan = (turns: Record<string, Turn[]> = {}, o: { date?: string; reviews?: { date: string; adjust: Adjust[] }[] } = {}) =>
  buildPlan({ program, catalogue, equipment, turns: new Map(Object.entries(turns)), known: new Map(), reviews: o.reviews ?? [], date: o.date ?? '2027-01-04' });
const m = (ex: string, w: number | null, r: number | null, at = 1, done = true): Mark => ({ ex, name: ex, w, r, done, at });
const none: DayState = { rows: {}, extras: {} };

/* ---- the plan ---- */
const { days, others } = plan();
const w1 = days.w1, [squat, raise] = w1.blocks[0]!.lifts as [PlanLift, PlanLift];

ok('with nothing logged every lift starts from its own start', () => {
  for (const d of Object.values(days)) for (const l of lifts(d)) {
    const f = program.days[d.key].blocks.flatMap((b) => b.exercises).find((e) => e.id === l.id)!;
    assert.equal(l.target.w, f.start.w, l.id); assert.equal(l.target.r, f.start.r, l.id);
    assert.equal(l.backup.target.w, f.backup.start.w, l.backup.id);
  }
});
ok('a set from before the program moves nothing in it, and does fill in the search', () => {
  const p = plan({ 'bb-back-squat': [{ date: '2026-12-24', sets: [{ w: 80, r: 10 }, { w: 80, r: 10 }, { w: 80, r: 10 }] }], 'lat-pulldown': [{ date: '2026-12-24', sets: [{ w: 100, r: 5 }] }] });
  assert.equal(p.days.w1.blocks[0]!.lifts[0]!.target.w, 80);
  assert.equal(p.others.find((l) => l.id === 'lat-pulldown')!.target.w, 100);
});
ok('three sets at the top of the range bring the next weight, at the bottom of the range', () => {
  const t = plan({ 'bb-back-squat': [{ date: '2027-01-04', sets: [10, 10, 10].map((r) => ({ w: 80, r })) }] }, { date: '2027-01-07' }).days.w1.blocks[0]!.lifts[0]!.target;
  assert.deepEqual([t.w, t.r, t.move], [85, 6, 'up']);
});
ok('a weight he changed himself is the one it builds on', () => {
  const t = plan({ 'bb-back-squat': [{ date: '2027-01-04', sets: [6, 6, 6].map((r) => ({ w: 85, r })) }] }, { date: '2027-01-07' }).days.w1.blocks[0]!.lifts[0]!.target;
  assert.deepEqual([t.w, t.r], [85, 7]);
});
ok('the farmer carry never asks for a plate that does not exist', () => {
  const l = plan({ 'farmer-carry': [{ date: '2027-01-05', sets: [60, 60, 60].map((r) => ({ w: 20, r })) }] }, { date: '2027-01-08' }).days.w2.blocks[4]!.lifts[1]!;
  assert.equal(l.id, 'farmer-carry'); assert.deepEqual([l.target.w, l.target.r], [20, 60]);
});
ok('a review changes one lift, once, until he does it again', () => {
  const reviews = [{ date: '2027-01-04', adjust: [{ id: 'bb-back-squat', w: 75, why: 'Your knee hurt on Monday.' }] }];
  const a = plan({}, { reviews, date: '2027-01-07' }).days.w1.blocks[0]!.lifts[0]!.target;
  assert.deepEqual([a.w, a.why, a.move], [75, 'Your knee hurt on Monday.', 'same']);
  /* Made lighter after a workout that had earned more: it never says "up". */
  const c = plan({ 'bb-back-squat': [{ date: '2027-01-04', sets: [10, 10, 10].map((r) => ({ w: 80, r })) }] }, { reviews, date: '2027-01-07' }).days.w1.blocks[0]!.lifts[0]!.target;
  assert.deepEqual([c.w, c.move], [75, 'down']);
  const b = plan({ 'bb-back-squat': [{ date: '2027-01-07', sets: [8, 8, 8].map((r) => ({ w: 75, r })) }] }, { reviews, date: '2027-01-12' }).days.w1.blocks[0]!.lifts[0]!.target;
  assert.deepEqual([b.w, b.r], [75, 9]);
});
ok('legs out and legs in are one machine with one stack; two lifts that only share a cable column are not', () => {
  const p = buildPlan({ program, catalogue, equipment, turns: new Map(), known: new Map([['machine-hip-abduction', [50, 70, 125, 155]], ['machine-hip-adduction', [50, 63, 70]], ['cable-fly', [10]]]), reviews: [], date: '2027-01-04' });
  const l = (id: string) => p.others.find((x) => x.id === id)!;
  assert.deepEqual(beside(70, 'pin', p.gear, l('machine-hip-abduction').known), [63, 77]);
  assert.deepEqual(new Set(l('machine-hip-adduction').known), new Set(l('machine-hip-abduction').known));
  assert.deepEqual(l('tricep-pushdown').known, []);
});
ok('every lift of the catalogue can be found, once, with a clean name', () => {
  assert.equal(new Set(others.map((l) => l.id)).size, others.length);
  for (const l of others) assert.doesNotMatch(l.name, /\b(BB|DB|RDL)\b|kg a side/, l.name);
  assert.equal(sayName('DB Lateral Raise'), 'Dumbbell lateral raise');
  assert.equal(sayName('Single-Leg RDL'), 'Single-leg Romanian deadlift');
  assert.equal(sayName('EZ Bar Skullcrusher'), 'EZ bar skullcrusher');
});

/* ---- finding a lift by typing: over the list he really searches ---- */
const found = (q: string) => searchLifts(q, others).map((l) => l.id);
ok('his words, and what other people call them, find the lift near the top', () => {
  const bad: string[] = [];
  for (const [q, id, top] of [['seated shoulder press', 'db-seated-ohp', 2], ['seated shoulder press', 'machine-shoulder-press', 2], ['seate dhosulder press', 'db-seated-ohp', 3], ['seate dhosulder press', 'machine-shoulder-press', 6], ['shoulder press', 'machine-shoulder-press', 6], ['shoulder press', 'db-seated-ohp', 6],
    ['shoulders', 'db-seated-ohp', 20], ['military press', 'bb-overhead-press', 6], ['ohp', 'bb-overhead-press', 6], ['tricpe push', 'tricep-pushdown', 2], ['ches supported row', 'chest-supported-row', 4], ['rdl', 'romanian-deadlift', 3], ['goblet', 'heavy-goblet-squat', 2], ['db fly', 'db-fly', 2],
    ['lat pull', 'lat-pulldown', 6], ['hip thr', 'machine-hip-thrust', 6], ['seated over head', 'db-seated-ohp', 4], ['leg ext', 'leg-extension', 2], ['farmers carry', 'farmer-carry', 3], ['dip', 'dip', 3], ['pull up', 'pullup', 4], ['ez curl', 'bb-curl', 3], ['sumo', 'sumo-goblet-squat', 1], ['sumo db squat', 'sumo-goblet-squat', 1], ['sumo goblet', 'sumo-goblet-squat', 1],['hammer', 'db-hammer-curl', 3],
    ['leg press', 'leg-press', 1], ['bench', 'bb-bench-press', 12], ['butterfly', 'pec-deck', 3], ['skull crusher', 'ez-skullcrusher', 3], ['abductor', 'machine-hip-abduction', 6], ['preacher', 'ez-preacher-curl', 1], ['core', 'plank', 20], ['biceps', 'bicep-curl', 12], ['calves', 'standing-calf-raise', 4], ['plank', 'plank', 1]] as const) {
    const at = found(q).indexOf(id); if (at < 0 || at >= top) bad.push(`"${q}" has ${id} at ${at + 1}, wanted in the first ${top}`);
  }
  assert.deepEqual(bad, []);
  assert.ok(!found('abduction').includes('machine-hip-adduction'), 'a real word is not a typo of another');
  assert.deepEqual(found('zzzzzzzz'), []);
});
ok('every lift comes up for every word of its name, in any order, with a typo, with a space misplaced', () => {
  const bad: string[] = [];
  for (const l of others) {
    const ws = l.name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ');
    const has = (q: string, top = Infinity) => { const at = found(q).indexOf(l.id); if (at < 0 || at >= top) bad.push(`${l.name}: "${q}" ${at < 0 ? 'finds nothing of it' : 'has it at ' + (at + 1)}`); };
    for (const w of ws) if (w.length > 2) has(w);
    has(ws.join(' '), 3); has([...ws].reverse().join(' '), 6); has(ws.join(''), 6);
    ws.forEach((w, i) => { if (w.length >= 6) { has(ws.map((x, k) => (k === i ? x[0]! + x[2] + x[1] + x.slice(3) : x)).join(' '), 8); has(ws.map((x, k) => (k === i ? x.slice(0, -2) + x.slice(-1) : x)).join(' '), 8); } });
    if (ws.length > 1 && ws.join('').length >= 10) has(ws[0]!.slice(0, -1) + ' ' + ws[0]!.slice(-1) + ws.slice(1).join(' '), 8);
  }
  assert.deepEqual(bad.slice(0, 25), [], `${bad.length} misses`);
});
ok('each part of the body lists its lifts', () => { const of = (x: string) => others.filter((l) => l.parts?.includes(x)).map((l) => l.id);
  for (const x of PARTS) assert.ok(of(x).length >= 8, `${x}: ${of(x).length}`);
  assert.ok(!of('Shoulders').includes('plank-shoulder-taps') && of('Shoulders').includes('machine-shoulder-press'));
  const nowhere = others.filter((l) => !l.parts?.length).map((l) => l.id); assert.deepEqual(nowhere.filter((id) => !/carry|hold/.test(id)), [], 'in no part of the body'); });

ok('every lift of the program has others that train the same, without its machine', () => {
  const by = new Map(others.map((l) => [l.id, l])), bad: string[] = [];
  for (const d of Object.values(days)) for (const l of lifts(d)) { const x = by.get(l.id)!; if (!others.some((o) => o.id !== l.id && o.move === x.move && (!o.held || o.held !== x.held))) bad.push(l.id); }
  assert.deepEqual(bad, []);
});

/* ---- the order of the sets ---- */
/* It was the plank beside the hip thrust, gone from the program since; the deadlift day has a pair in the same place. */
ok('December 26: a plank he passed over does not come back until the rest is done', () => {
  const d = days.w2, three = (id: string, at: number): Mark[] => [0, 1, 2].map((i) => ({ ex: id, name: id, w: 50, r: 10, done: true, at: at + i }));
  const [thrust, plank] = d.blocks[0]!.lifts, [press, row] = d.blocks[1]!.lifts;
  const rows: Record<string, Mark[]> = { [thrust!.id]: three(thrust!.id, 1) }, left = { [plank!.id]: true };
  const id = (s: { block: number; lift: number } | null) => s && d.blocks[s.block]!.lifts[s.lift]!.id;
  assert.equal(id(nextStep(d, rows, {}, lastBlock(d, rows), left)), press!.id);
  rows[press!.id] = three(press!.id, 10); rows[row!.id] = three(row!.id, 20);
  assert.equal(lastBlock(d, rows), 1);
  assert.equal(id(nextStep(d, rows, {}, 1)), d.blocks[2]!.lifts[0]!.id, 'forward, even when he did not walk away from it');
  for (const b of d.blocks.slice(2)) for (const l of b.lifts) rows[l.id] = three(l.id, 30);
  assert.equal(id(nextStep(d, rows, {}, 4, left)), plank!.id, 'and it is not lost');
});
ok('one set of each, round by round, then the next stop, 24 in all', () => {
  const rows: DayState['rows'] = {}; const seen: string[] = [];
  for (let s = nextStep(w1, rows, {}, 0); s; s = nextStep(w1, rows, {}, s.block)) {
    const l = w1.blocks[s.block]!.lifts[s.lift]!;
    seen.push(`${l.id}:${s.set}`);
    (rows[l.id] ??= [])[s.set - 1] = m(l.id, 1, 5);
    if (seen.length > 40) break;
  }
  assert.equal(seen.length, 24);
  assert.deepEqual(seen.slice(0, 7), ['bb-back-squat:1', 'db-lateral-raise:1', 'bb-back-squat:2', 'db-lateral-raise:2', 'bb-back-squat:3', 'db-lateral-raise:3', 'bb-row:1']);
});
ok('it stays at the stop he is at while that has sets left', () => {
  const s = nextStep(w1, { [squat.id]: [m(squat.id, 80, 7)] }, {}, 3)!;
  assert.equal(s.block, 3);
  assert.deepEqual(stepIn(w1, 0, { [squat.id]: [m(squat.id, 80, 7)] }, {}), { block: 0, lift: 1, set: 1 });
});
ok('a skipped lift asks for nothing and the other one goes on alone', () => {
  assert.deepEqual(stepIn(w1, 0, { [squat.id]: [m(squat.id, 80, 7)] }, { [raise.id]: true }), { block: 0, lift: 0, set: 2 });
});
ok('an undone set is asked for again', () => {
  assert.equal(stepIn(w1, 0, { [squat.id]: [m(squat.id, null, null, 2, false)] }, {})!.set, 1);
});
/* ---- what is saved, back on the screen ---- */
const sv = (exerciseId: string, idx: number, w: number | null, r: number | null, o: Partial<SavedSet> = {}): SavedSet =>
  ({ exerciseId, name: exerciseId, idx, w, r, done: true, swappedFrom: null, day: 'w1', at: 10, ...o });
ok('a set done with another lift sits in the place it replaced', () => {
  const s = fromSaved(w1, [sv(squat.id, 1, 80, 7), sv('hack-squat', 2, 35, 8, { swappedFrom: squat.id })]);
  assert.deepEqual(doneIn(s.rows[squat.id]).map((x) => x.ex), [squat.id, 'hack-squat']);
  assert.deepEqual(s.extras, {});
});
ok('one lift in two places on one day never shares a number, and comes back where it was', () => {
  const s: DayState = { rows: { [squat.id]: [{ ...m('hack-squat', 35, 8), n: 1 }, m(squat.id, 80, 7)] }, extras: {} };
  assert.deepEqual([1, 2].map((i) => numberOf(s, 'hack-squat', true, i, 'hack-squat')), [11, 2]);
  assert.equal(numberOf(s, squat.id, false, 1, 'hack-squat'), 1, 'correcting a set keeps its number');
  assert.equal(numberOf({ rows: { [squat.id]: [m('hack-squat', null, null, 1, false)] }, extras: {} }, 'hack-squat', true, 1, 'hack-squat'), 1, 'a set taken back frees it');
  const back = fromSaved(w1, [sv('hack-squat', 1, 35, 8, { swappedFrom: squat.id }), sv(squat.id, 2, 80, 7), sv('hack-squat', 11, 40, 6)]);
  assert.deepEqual([back.rows[squat.id]!.map((x) => x?.w), back.extras['hack-squat']!.map((x) => x?.w)], [[35, 80], [40]]);
  assert.deepEqual(setsOf(back, 'hack-squat'), [{ w: 35, r: 8 }, { w: 40, r: 6 }]);
  assert.deepEqual([1, 8, 11, 18, 23].map(posOf), [1, 8, 1, 8, 3]);
});
ok('a lift that is in no place of the plan is one he added', () => {
  assert.deepEqual(Object.keys(fromSaved(w1, [sv('dip', 1, null, 5)]).extras), ['dip']);
});
ok('an empty row of another lift never hides a done set', () => {
  const s = fromSaved(w1, [sv(squat.id, 1, 80, 7, { at: 1 }), sv('hack-squat', 1, null, null, { swappedFrom: squat.id, done: false, at: 5 })]);
  assert.equal(s.rows[squat.id]![0]!.ex, squat.id);
});
ok('the later tap wins between the phone and the server', () => {
  const server = fromSaved(w1, [sv(squat.id, 1, 80, 7, { at: 10 })]);
  const phone: DayState = { rows: { [squat.id]: [m(squat.id, 80, 6, 11), m(squat.id, 80, 6, 12)] }, extras: {} };
  const both = merge(server, phone).rows[squat.id]!;
  assert.deepEqual(both.map((x) => x!.r), [6, 6]);
  assert.equal(merge(fromSaved(w1, [sv(squat.id, 1, 80, 9, { at: 99 })]), phone).rows[squat.id]![0]!.r, 9);
});
ok('a fourth set and an added lift are counted apart', () => {
  const four = [1, 2, 3, 4].map((i) => m(squat.id, 80, 7, i));
  assert.deepEqual(counts(w1, { rows: { [squat.id]: four }, extras: { dip: [m('dip', null, 5)] } }), { done: 3, planned: 24, extra: 2 });
  assert.deepEqual(counts(w1, none), { done: 0, planned: 24, extra: 0 });
});
ok('the next set takes the weight he just used, not the one asked for, and never another lift\'s', () => {
  assert.equal(weightNow(squat, undefined, undefined), 80);
  assert.equal(weightNow(squat, [m(squat.id, 75, 7)], undefined), 75);
  assert.equal(weightNow(squat, [m(squat.id, 75, 7)], 77.5), 77.5);
  assert.equal(weightNow(squat.backup, [m(squat.id, 75, 7)], undefined), 35);
  assert.equal(weightNow(w1.blocks[1]!.lifts[1]!, undefined, 20), null, 'no weight on a knee raise');
});
ok('the pair alternates by itself, with rest after the round', () => {
  const go = (a: number, b: number, lift: number, alone = false, skip: Record<string, boolean> = {}) => follow(w1, { [squat.id]: Array.from({ length: a }, () => m(squat.id, 80, 7)), [raise.id]: Array.from({ length: b }, () => m(raise.id, 10, 15)) }, skip, { block: 0, lift }, alone);
  assert.deepEqual(go(1, 0, 0), { block: 0, lift: 1, rest: false });
  assert.deepEqual(go(1, 1, 1), { block: 0, lift: 0, rest: true });
  assert.deepEqual(go(3, 3, 1), { block: 1, lift: 0, rest: false });
  assert.deepEqual(go(1, 0, 0, false, { [raise.id]: true }), { block: 0, lift: 0, rest: true });
});
ok('gone past the partner by hand: this lift to its end, then the partner', () => {
  const go = (a: number, b: number) => follow(w1, { [squat.id]: Array.from({ length: a }, () => m(squat.id, 80, 7)), [raise.id]: Array.from({ length: b }, () => m(raise.id, 10, 15)) }, {}, { block: 0, lift: 0 }, true);
  assert.deepEqual(go(2, 0), { block: 0, lift: 0, rest: true });
  assert.deepEqual(go(3, 0), { block: 0, lift: 1, rest: true });
});
ok('followed to the end from anywhere, every planned set is asked for once', () => {
  for (const d of Object.values(days)) for (const alone of [false, true]) for (let b = 0; b < d.blocks.length; b++) for (let lift = 0; lift < d.blocks[b]!.lifts.length; lift++) {
    const rows: DayState['rows'] = {}; let at: { block: number; lift: number } | null = { block: b, lift }, k = 0;
    while (at && k < 60) { const l: { id: string } = d.blocks[at.block]!.lifts[at.lift]!; (rows[l.id] ??= []).push(m(l.id, 1, 5)); k++; at = follow(d, rows, {}, at, alone); }
    assert.equal(k, lifts(d).length * 3); for (const l of lifts(d)) assert.equal(rows[l.id]!.length, l.sets, l.id);
  }
});
ok('the reps of the next set are the ones he just did', () => {
  assert.equal(repsNow(squat, undefined, undefined), 7);
  assert.equal(repsNow(squat, [m(squat.id, 80, 9)], undefined), 9);
  assert.equal(repsNow(squat, [m(squat.id, 80, 9)], 6), 6);
  assert.equal(repsNow(squat.backup, [m(squat.id, 80, 9)], undefined), 8);
});
ok('sets are said short', () => {
  assert.equal(setsText([{ w: 80, r: 8 }, { w: 80, r: 7 }, { w: 85, r: 6 }]), '80 × 8, 7 · 85 × 6');
  assert.equal(setsText([{ w: null, r: 15 }, { w: null, r: 12 }]), '15, 12');
  assert.equal(setsText([{ w: 20, r: 40 }], true), '20 × 40 s');
});
if (!process.exitCode) console.log(`${n} checks passed`);
