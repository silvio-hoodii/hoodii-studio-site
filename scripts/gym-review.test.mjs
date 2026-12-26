/* What the review after a workout may say and change. Run:
 *   node --experimental-strip-types scripts/gym-review.test.mjs */
import assert from 'node:assert/strict';
import { buildPlan } from '../src/lib/gym/plan.mts';
import { files } from './lib/gym-data.mjs';
import { accept, factsOf, near, plainLine, prompt, tellHim } from './lib/gym-review-rules.mjs';

let n = 0;
const ok = (name, f) => { try { f(); n++; } catch (e) { console.error(`FAIL  ${name}\n${e.message}`); process.exitCode = 1; } };
const f = files();
const plan = (turns, date) => buildPlan({ ...f, turns: new Map(Object.entries(turns)), known: new Map(), reviews: [], date });
const S = (id, name, w, r, instead = null) => ({ id, name, w, r, instead });
const squat3 = [10, 10, 10].map((r) => S('bb-back-squat', 'Back squat', 80, r));
const sets = [...squat3, S('hack-squat', 'Hack squat machine', 35, 8, 'leg-press'), S('dip', 'Dip', null, 6)];
const asked = plan({}, '2027-01-04'), next = plan({ 'bb-back-squat': [{ date: '2027-01-04', sets: squat3 }] }, '2027-01-05');
const facts = factsOf({ asked: asked.days.w1, next: next.days.w1, gear: asked.gear, date: '2027-01-04', minutes: 61, sets, notes: ['Left knee hurt a bit on the squats'] });
const by = (id) => facts.lifts.find((l) => l.id === id);
const say = (o) => accept(JSON.stringify(o), facts);

ok('the facts: asked, done, next', () => {
  assert.deepEqual([by('bb-back-squat').asked, by('bb-back-squat').did, by('bb-back-squat').next, by('bb-back-squat').move], ['80 × 7', '80 × 10, 10, 10', '85 × 6', 'up']);
  assert.equal(by('leg-press').didInstead, 'Hack squat machine 35 × 8'); assert.equal(by('bicep-curl').skipped, true);
  assert.deepEqual(facts.added, ['Dip 6']); assert.equal(facts.setsDone, 4); assert.equal(facts.setsPlanned, 24);
});
ok('the weights offered can be loaded and stay within a tenth', () => {
  assert.deepEqual(by('bb-back-squat').canUse, [80, 85, 90]); assert.deepEqual(by('bicep-curl').canUse, [18, 20, 22]);
  assert.deepEqual(by('hanging-leg-raise').canUse, []); assert.deepEqual(near(10, 'db', asked.gear, []).includes(10), true);
});
ok('a good answer is taken as it is', () => {
  const a = say({ line: 'You wrote that your knee hurt, so the squat stays at 80 next time.', adjust: [{ id: 'bb-back-squat', w: 80, r: 8, why: 'Your knee hurt last time, so no more weight yet.' }] });
  assert.equal(a.ok, true, a.why); assert.deepEqual(a.adjust, [{ id: 'bb-back-squat', w: 80, r: 8, why: 'Your knee hurt last time, so no more weight yet.' }]);
});
ok('words around the JSON do no harm', () => assert.equal(accept('```json\n{"line":"Squat goes up to 85 next time.","adjust":[]}\n```', facts).ok, true));
ok('a change that changes nothing is left out', () => assert.deepEqual(say({ line: 'Squat goes up to 85.', adjust: [{ id: 'bb-back-squat', w: 85, r: 6, why: 'The next weight up.' }] }).adjust, []));
for (const [name, o, why] of [
  ['a weight that is too far', { line: 'Squat drops to 60.', adjust: [{ id: 'bb-back-squat', w: 60, r: 8, why: 'Your knee hurt.' }] }, 'not a weight'],
  ['a weight nobody can load', { line: 'Squat at 82 next time.', adjust: [{ id: 'bb-back-squat', w: 82, r: 8, why: 'Your knee hurt.' }] }, 'not a weight'],
  ['reps outside the range', { line: 'Squat at 80 again.', adjust: [{ id: 'bb-back-squat', w: 80, r: 12, why: 'Your knee hurt.' }] }, 'reps for'],
  ['another lift', { line: 'Squat out, front squat in.', adjust: [{ id: 'front-squat', w: 60, r: 8, why: 'Your knee hurt.' }] }, 'not in this workout'],
  ['a weight on a knee raise', { line: 'Knee raises get a weight.', adjust: [{ id: 'hanging-leg-raise', w: 5, r: 8, why: 'They were easy.' }] }, 'not a weight'],
  ['three changes', { line: 'Everything lighter.', adjust: [1, 2, 3].map(() => ({ id: 'bb-back-squat', w: 80, r: 8, why: 'Your knee hurt.' })) }, 'at most two'],
  ['a number from nowhere', { line: 'You are 14 percent stronger.', adjust: [] }, 'in no fact'],
  ['a long line', { line: 'x'.repeat(230), adjust: [] }, 'characters'],
  ['a dash', { line: 'Squat went up \u2014 good.', adjust: [] }, 'punctuation'],
  ['talk about itself', { line: 'The AI made the squat lighter.', adjust: [] }, 'plumbing'],
]) ok(`refused: ${name}`, () => { const a = say(o); assert.equal(a.ok, false); assert.match(a.why, new RegExp(why)); });
for (const line of ['Your back squat goes up to 140 next time.', 'Leg press stays at 140 and the back squat goes up to 140.', 'You did 80 on the leg press.', 'The squat went well. It goes up to 140.'])
  ok(`refused, the number of another lift: ${line}`, () => { const a = say({ line, adjust: [] }); assert.equal(a.ok, false); assert.match(a.why, /another lift/); });
for (const line of ['Your back squat goes up to 85 next time.', 'Squat goes up to 85 and the leg press waits at 140.', 'You did 4 of 24 sets, so squat day comes again.', 'The squat went well. It goes up to 85.', 'You did the hack squat machine at 35 for the leg press.'])
  ok(`taken: ${line}`, () => { const a = say({ line, adjust: [] }); assert.equal(a.ok, true, a.why); });
/* What the job wrote on made-up workouts, and the check refused: true answers about pain. */
{
  const d = plan({}, '2027-01-05').days.w2, did = [10, 10, 10].map((r) => S('romanian-deadlift', 'Romanian deadlift', 80, r));
  const sore = factsOf({ asked: d, next: plan({ 'romanian-deadlift': [{ date: '2027-01-05', sets: did }] }, '2027-01-06').days.w2, gear: asked.gear, date: '2027-01-05', minutes: 70, sets: did, notes: ['Lower back felt tight on the deadlift'] });
  for (const [line, why] of [['Romanian deadlift stays at 80 next time, because your lower back felt tight.', 'Your lower back felt tight with 80 kg, so it stays there.'], ['Your lower back felt tight, so the deadlift stays at 80 with 8 reps.', 'Lower back was tight, so 80 kg again.']])
    ok(`taken: ${line}`, () => { const a = accept(JSON.stringify({ line, adjust: [{ id: 'romanian-deadlift', w: 80, r: 8, why }] }), sore); assert.equal(a.ok, true, a.why); assert.equal(a.adjust.length, 1); });
  ok('the carry offers no plate that does not exist', () => assert.deepEqual(sore.lifts.find((l) => l.id === 'farmer-carry').canUse, [20]));
}
const knee = (w, r) => [{ id: 'bb-back-squat', w, r, why: 'Your knee hurt on the squats, so it is lighter.' }];
for (const [line, adjust] of [['Your back squat goes up to 85 next time.', knee(80, 8)], ['Back squat goes down to 80 because you missed reps.', []], ['Leg press goes up to 61 next time.', []], ['Back squat drops to 85 next time.', []],
  ['Your knee hurt, so the back squat stays at 80 next time.', []], ['Your knee hurt, so the back squat is lighter next time.', []], ['Your knee hurt, so the reps drop to 5 on the back squat.', knee(80, 8)]])
  ok(`refused, not what the page will ask: ${line}`, () => { const a = say({ line, adjust }); assert.equal(a.ok, false, line); });
for (const [line, adjust] of [['Your knee hurt, so the back squat stays at 80 next time.', knee(80, 8)], ['Back squat goes up to 85 × 6 next time.', []], ['Leg press goes to 140 next time.', []],
  ['Back squat does not go up to 85 yet, because your knee hurt.', knee(80, 8)], ['Your knee hurt, so the back squat stays at 80 rather than go up to 85.', knee(80, 8)],
  ['Back squat goes up to 85, so on the back squat the reps drop to 6.', []], ['Your knee hurt, so the back squat is lighter next time.', knee(80, 8)]])
  ok(`taken: ${line}`, () => { const a = say({ line, adjust }); assert.equal(a.ok, true, a.why); });
ok('a second try is told why the first was refused', () => assert.match(prompt(facts, '140 belongs to another lift'), /refused, because: 140 belongs/));
ok('three workouts nobody read: one email, not one for each workout after it', () => {
  const p = (m) => ({ written_by: 'plain', mailed_at: m });
  assert.deepEqual([tellHim([p(), p()]), tellHim([p(), p(), p()]), tellHim([p(), p('x'), p(), p()]), tellHim([p(), p(), p(), p()])], [false, true, false, true]);
});
ok('no answer at all is refused', () => assert.equal(accept('Credit balance is too low', facts).ok, false));
ok('the plain line is made of facts', () => assert.equal(plainLine(facts), 'Squat, back, chest: 4 of 24 sets. Next time back squat goes up to 85.'));
ok('his note goes to the reader, the inner fields do not', () => { const p = prompt(facts); assert.ok(p.includes('Left knee hurt')); assert.ok(!p.includes('nextW')); });
if (!process.exitCode) console.log(`${n} checks passed`);
