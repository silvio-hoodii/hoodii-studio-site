/* Breaks each rule of validate.mjs once and watches it refuse. A gate nobody has seen refuse may be matching nothing.
 *   node --experimental-strip-types content/gym/validate.test.mjs */
import { check, daysHash, readAll } from './validate.mjs';

const real = readAll();
let failed = 0, n = 0;
/** `break_` spoils a copy; `want` is a piece of the refusal, or null when it must pass. */
function t(name, break_, want) {
  n++;
  const all = structuredClone(real);
  break_(all.program, all);
  const got = check(all);
  const ok = want == null ? got.length === 0 : got.some((g) => g.includes(want));
  if (!ok) { failed++; console.error(`FAIL  ${name}\n      wanted ${want ?? 'no problem'}\n      got    ${got.join('\n             ') || 'no problem'}`); }
}
const stop = (p, d, i) => p.days[d].blocks[i];
/** A change of the list with his words on it, as it has to be made. */
const agreed = (p) => { p.frozen.daysHash = daysHash(p.days); p.frozen.changes.push({ on: '2027-01-20', hash: p.frozen.daysHash, hisWords: 'words of his that are long enough' }); };

t('the real program passes', () => {}, null);

/* the lock */
t('one more set', (p) => { stop(p, 'w1', 0).exercises[0].sets = 4; }, 'the list of lifts changed');
t('another range', (p) => { stop(p, 'w1', 0).exercises[0].reps = [5, 8]; }, 'the list of lifts changed');
t('another backup', (p) => { stop(p, 'w1', 0).exercises[0].backup.id = 'front-squat'; }, 'the list of lifts changed');
t('two lifts change places', (p) => { p.days.w1.blocks.reverse(); }, 'the list of lifts changed');
t('a new hash and nobody asked him', (p) => { stop(p, 'w1', 1).exercises.reverse(); p.frozen.daysHash = daysHash(p.days); }, 'does not carry the locked hash');
t('a change without his words', (p) => { stop(p, 'w1', 1).exercises.reverse(); agreed(p); p.frozen.changes.at(-1).hisWords = 'ok'; }, 'no words of his');
t('a change with his words', (p) => { stop(p, 'w1', 1).exercises.reverse(); agreed(p); }, null);
t('a new start weight or a better sentence is not a change', (p) => { stop(p, 'w1', 0).exercises[0].start.w = 85; stop(p, 'w1', 0).exercises[0].why += ' More.'; }, null);
t('the lock ends early', (p) => { p.frozen.until = '2027-01-10'; }, 'ends before the program');

/* what he asked for */
t('the squat goes', (p) => { for (const d of Object.values(p.days)) for (const b of d.blocks) for (const e of b.exercises) if (/squat/.test(e.id)) e.id = 'leg-extension'; agreed(p); }, 'goal.keep a squat');
t('a stop that is no superset', (p) => { stop(p, 'w2', 1).exercises.pop(); agreed(p); }, 'is not a pair');
t('a lift alone with no reason', (p) => { delete stop(p, 'w3', 3).alone; }, 'is not a pair');
t('no reason for a lift', (p) => { stop(p, 'w3', 0).exercises[0].why = ''; }, 'no reason');

/* the pair and the place */
t('two chest lifts together', (p) => { stop(p, 'w1', 2).exercises[1] = structuredClone(stop(p, 'w3', 1).exercises[0]); agreed(p); }, 'both work chest');
t('a backup that spoils the pair', (p) => { stop(p, 'w3', 1).exercises[1].backup.id = 'db-flat-press'; agreed(p); }, 'both work chest');
t('a pair in two places', (p) => { const b = stop(p, 'w1', 0); b.exercises[1].id = 'tricep-pushdown'; agreed(p); }, 'two places');
t('two machines of one row (his December 26)', (p) => { stop(p, 'w3', 4).exercises[1] = structuredClone(stop(p, 'w3', 3).exercises[0]); p.days.w3.blocks.splice(3, 1); agreed(p); }, 'are two machines');
t('dumbbells at the pin machines', (p) => { stop(p, 'w3', 4).exercises[1].id = 'db-lateral-raise'; agreed(p); }, 'has to be carried');
t('the backup is already in the workout', (p) => { stop(p, 'w1', 0).exercises[0].backup.id = 'leg-press'; agreed(p); }, 'already in this workout');
t('a lift the gym does not have', (p) => { stop(p, 'w1', 0).exercises[0].id = 'log-press'; agreed(p); }, 'not in movements.json');

/* the weights */
t('a bar that cannot be loaded', (p) => { stop(p, 'w1', 0).exercises[0].start.w = 81; }, 'cannot be made');
t('a dumbbell that is not on the rack', (p) => { stop(p, 'w1', 3).exercises[1].start.w = 21; }, 'no 21 kg dumbbell');
t('a weight on a knee raise', (p) => { stop(p, 'w1', 1).exercises[1].start.w = 10; }, 'done without one');
t('push-ups on the floor', (p) => { stop(p, 'w2', 3).exercises[0].id = 'pushup'; agreed(p); }, 'open floor');
t('a plank as the backup', (p) => { stop(p, 'w1', 1).exercises[1].backup.id = 'plank'; agreed(p); }, 'open floor');
t('a start outside its range', (p) => { stop(p, 'w1', 0).exercises[0].start.r = 12; }, 'outside 6 to 10');

/* the rest */
t('a start that is no Monday', (p) => { p.start = '2027-01-05'; }, 'not a Monday');
t('a test lift that is not in it', (p) => { p.tests.push('bb-bench-press'); }, 'is not in the program');
t('a study without a link', (p) => { p.sources[0].url = 'pubmed'; }, 'needs a claim');
t('the same id twice in the catalogue', (p, a) => { const m = Object.values(a.catalogue.movements)[0]; m.variants.push(structuredClone(m.variants[0])); }, 'the same id twice');
t('a station that is not there', (p, a) => { Object.values(a.catalogue.movements)[0].variants[0].station = 'moon'; }, 'is not in the gym');

console.log(failed ? `${failed} of ${n} FAILED` : `${n} checks passed`);
process.exit(failed ? 1 : 0);
