/* Regression suite for src/lib/gym/round.mts.
 *
 *   node --experimental-strip-types src/lib/gym/round.test.ts
 *
 * The first case is his real week of 2026-12-10: Lower 1 next, and every other day done since it.
 */
import { doneThisRound, type RoundRow } from './round.mts';

const ROT = ['lo1', 'up1', 'lo2', 'up2', 'lo3'];
const row = (date: string, day: string | null, setsLogged = 15, status: string | null = 'finished', extrasLogged = 0): RoundRow =>
  ({ date, day, status, setsLogged, setsPrescribed: 21, extrasLogged });

let failed = 0;
function eq(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) console.log(`ok   ${name}`);
  else { failed++; console.log(`FAIL ${name}\n  got  ${g}\n  want ${w}`); }
}
const keys = (o: object) => Object.keys(o).sort();

const real = [row('2026-12-07', 'lo3', 17), row('2026-12-04', 'up2', 18), row('2026-12-03', 'lo2', 3, 'finished', 12),
  row('2026-11-28', 'up1', 21), row('2026-11-27', 'lo1', 12), row('2026-11-25', 'lo3')];
eq('his week: four days done, lo1 next is not', keys(doneThisRound(real, ROT, 'lo1', '2026-12-10')), ['lo2', 'lo3', 'up1', 'up2']);
eq('the date and counts come from the newest row', doneThisRound(real, ROT, 'lo1', '2026-12-10').up2,
  { date: '2026-12-04', status: 'finished', setsLogged: 18, setsPrescribed: 21, extrasLogged: 0 });
eq('a day trained today is left to its own tab', keys(doneThisRound(real, ROT, 'lo1', '2026-12-07')), ['lo2', 'up1', 'up2']);
/* A rolling window, not a calendar week: after lo1, up1 is next and the four days since the last up1
   are the done ones (each says its own date). */
eq('after lo1, the window rolls to the last up1', keys(doneThisRound([row('2026-12-11', 'lo1'), ...real], ROT, 'up1', '2026-12-12')), ['lo1', 'lo2', 'lo3', 'up2']);
eq('a cut-short next day is passed over, the rest still count',
  keys(doneThisRound([row('2026-12-08', 'lo1', 4, 'cutshort'), ...real], ROT, 'lo1', '2026-12-10')), ['lo2', 'lo3', 'up1', 'up2']);
eq('free day and unknown keys are skipped', keys(doneThisRound([row('2026-12-08', 'free'), row('2026-12-08', null), ...real], ROT, 'lo1', '2026-12-10')), ['lo2', 'lo3', 'up1', 'up2']);
eq('a session with nothing logged is not done', keys(doneThisRound([row('2026-12-08', 'up1', 0), row('2026-12-07', 'lo3')], ROT, 'lo1', '2026-12-10')), ['lo3']);
eq('a lap stops the walk', keys(doneThisRound([row('2026-12-08', 'up2'), row('2026-12-07', 'lo3'), row('2026-12-06', 'up2'), row('2026-12-05', 'lo2')], ROT, 'lo1', '2026-12-10')), ['lo3', 'up2']);
eq('older than 14 days is not done', keys(doneThisRound([row('2026-11-20', 'up2')], ROT, 'lo1', '2026-12-10')), []);

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log('\nall round cases pass');
