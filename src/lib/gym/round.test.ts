/* Regression suite for src/lib/gym/round.mts.
 *
 *   node --experimental-strip-types src/lib/gym/round.test.ts
 *
 * The first case is his real week of 2026-12-10: Lower 1 next, and every other day done since it.
 */
import { doneThisRound, pickNextDay, type RoundRow } from './round.mts';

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
/* Which session is next (2026-12-18). Newest first. */
const inOrder = ['lo3', 'up2', 'lo2', 'up1', 'lo1'];
eq('lower 3 yesterday: not lower again', pickNextDay(inOrder, ROT, 1), 'up1');
eq('lower 3 today: the next line is not lower either', pickNextDay(inOrder, ROT, 0), 'up1');
eq('lower 3 two days ago: lower 1, as the rotation', pickNextDay(inOrder, ROT, 2), 'lo1');
eq('then the day after upper 1: lower 1 was not skipped', pickNextDay(['up1', 'lo3', 'up2', 'lo2', 'lo1'], ROT, 1), 'lo1');
eq('in order, the day after lower 1 is upper 1', pickNextDay(['lo1', 'lo3', 'up2', 'lo2', 'up1'], ROT, 1), 'up1');
eq('nothing logged: the first day', pickNextDay([], ROT, null), 'lo1');
eq('only lower 1 ever: the rotation order', pickNextDay(['lo1'], ROT, 3), 'up1');
{
  let days = inOrder; const seen: string[] = [];
  for (let i = 0; i < 20; i++) { const n = pickNextDay(days, ROT, 1); seen.push(n); days = [n, ...days.filter((d) => d !== n)]; }
  eq('20 days in a row: never the same half twice', seen.some((d, i) => i > 0 && d.slice(0, 2) === seen[i - 1]!.slice(0, 2)), false);
  eq('20 days in a row: every session comes round', [...new Set(seen)].sort(), [...ROT].sort());
}
const now1218 = [row('2026-12-17', 'lo3'), row('2026-12-16', 'up2'), row('2026-12-12', 'lo2'), row('2026-12-11', 'up1'), row('2026-12-10', 'lo1')];
eq('12-18: upper 1 next, lower 1 and upper 1 both open', keys(doneThisRound(now1218, ROT, 'up1', '2026-12-18')), ['lo2', 'lo3', 'up2']);
eq('older than 14 days is not done', keys(doneThisRound([row('2026-11-20', 'up2')], ROT, 'lo1', '2026-12-10')), []);

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log('\nall round cases pass');
