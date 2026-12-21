/* REGRESSION SUITE FOR THE PROGRESSION ENGINE.
 *
 *   node --experimental-strip-types src/lib/gym/progression.test.ts
 *
 * `suggest` decides what goes on the bar. It is the single highest-consequence pure function on this
 * site and it had NO tests, which is how three separate defects reached his cards at once and were
 * found by an audit reading the code rather than by anything running:
 *
 *   The bodyweight branch returned `reps: top` once he passed the top of the range, so the card asked
 *   him to do FEWER than he had just done, and the app wrote that number into his log. Straight from
 *   gym_set: box-jump 2026-08-27, three sets of 10 reps, suggested_reps 5, three times. Farmer carry
 *   2026-08-25, 130 seconds, suggested 40.
 *
 *   The stall detector counted a DATE as a session. Two dates holding one set each plus one holding
 *   three read as "stalled 3 sessions", and the front squat card said deload to 105 two days after he
 *   did three sets of eight against a prescription of two. /gym/log exists precisely because his
 *   sessions are under-logged: 31 lifting sessions in June and July have no app rows at all.
 *
 *   The weighted branch always ADDED an increment, including on the assisted pull-up, which logs
 *   COUNTERWEIGHT. Its own cue on the same card reads "it is the one number here that should go DOWN
 *   over time", so the app was about to print "+10 lb" directly above that sentence.
 *
 * EVERY CASE USES HIS REAL LOGGED NUMBERS, because a fixture invented to suit the fix proves the fix
 * agrees with itself. And every fix is paired with the case that would catch it OVERSHOOTING: the
 * deload must still fire on three genuine sessions, and an ordinary lift must still go up. A gate
 * watched refusing and never watched permitting is a gate that might refuse everything.
 */
/* THE EXTENSION IS REQUIRED, and it is the same trap `coverage.mts` documents from the other side.
 * Node's own ESM resolver does not guess extensions, so a bare './progression' specifier throws
 * ERR_MODULE_NOT_FOUND when node runs this file directly. tsconfig carries
 * `allowImportingTsExtensions` for exactly this, added when coverage.mts had to be runnable without a
 * build step. Typecheck and Next both accept it; node requires it. */
import fs from 'node:fs';
import { suggest, RUNG_TOLERANCE } from './progression.ts';
import type { LastSession, PlanInput, Suggestion } from './progression.ts';

let failed = 0;
let ran = 0;

function check(name: string, got: Suggestion, want: (s: Suggestion) => boolean, expected: string) {
  ran++;
  if (want(got)) {
    console.log(`ok    ${name}`);
    return;
  }
  failed++;
  console.log(`FAIL  ${name}`);
  console.log(`        expected ${expected}`);
  console.log(`        got weight=${got.weight} reps=${got.reps}`);
  console.log(`        ${got.reason}`);
}

const sets = (n: number, weight: number | null, reps: number) =>
  Array.from({ length: n }, () => ({ weight, reps }));
const session = (date: string, n: number, weight: number | null, reps: number): LastSession =>
  ({ date, sets: sets(n, weight, reps) });
const plan = (p: PlanInput): PlanInput => ({ today: '2026-08-28', ...p });
/** One logged session from [weight, reps] rows, in the order he typed them. */
const logged0 = (date: string, rows: [number | null, number][]): LastSession =>
  ({ date, sets: rows.map(([weight, reps]) => ({ weight, reps })) });

/* ---- the bodyweight and timed branch ---------------------------------------------------------- */

check(
  'box jump: 10 reps done, never suggest fewer than 10',
  suggest(session('2026-08-27', 3, null, 10), plan({ type: 'bodyweight', targetReps: 3 })),
  (s) => s.reps >= 10,
  'reps at or above 10, his own last session (the card printed 5)',
);

check(
  'an UNLOADED hold: 130 seconds done, never suggest 42',
  suggest(session('2026-08-25', 2, null, 130), plan({ type: 'timed', targetReps: 40 })),
  (s) => s.reps >= 130,
  'reps at or above 130 (the card printed 42 after the unit fix)',
);

/* HIS REAL CARRY, 2026-10-04: 50 lb a hand for 125 s twice on 2026-09-29, prescription 40 s. The card
   read "x 125s" with no weight. A loaded hold past the top earns the next dumbbell and the clock resets,
   which is the weighted lifts' double progression. */
check(
  'farmer carry at 50 lb for 125 s: the next dumbbell, back to 40 s',
  suggest(session('2026-09-29', 2, 50, 125), plan({ type: 'timed', targetReps: 40, ladder: [10, 12.5, 15, 17.5, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90], today: '2026-10-05' })),
  (s) => s.weight === 55 && s.reps === 40,
  '55 lb x 40 s (it printed x 125s with no weight)',
);

check(
  'a loaded hold inside the range shows its load and adds 5 s',
  suggest(session('2026-09-29', 2, 50, 30), plan({ type: 'timed', targetReps: 40, today: '2026-10-05' })),
  (s) => s.weight === 50 && s.reps === 35,
  '50 lb x 35 s: the load stays on the card, the clock moves',
);

check(
  'pushup: still asks for one more when he is INSIDE the range',
  suggest(session('2026-08-25', 3, null, 9), plan({ type: 'bodyweight', targetReps: 8 })),
  (s) => s.reps === 10,
  'reps 10, one above his 9: the fix must not flatten normal progression',
);

/* ---- the stall detector ------------------------------------------------------------------------ */

check(
  'front squat: two single-set days must not read as a stall',
  suggest(session('2026-08-27', 3, 115, 8), plan({
    type: 'weighted', targetReps: 8, increment: 5,
    recent: [session('2026-08-27', 3, 115, 8), session('2026-08-23', 1, 115, 8), session('2026-08-18', 1, 115, 8)],
  })),
  (s) => s.weight === 115,
  'hold at 115 (the card said deload to 105)',
);

check(
  'front squat: three FULL stalled sessions still deload',
  suggest(session('2026-08-27', 3, 115, 8), plan({
    type: 'weighted', targetReps: 8, increment: 5,
    recent: [session('2026-08-27', 3, 115, 8), session('2026-08-23', 3, 115, 8), session('2026-08-18', 3, 115, 8)],
  })),
  (s) => s.weight === 105,
  'deload to 105: the fix must not disable the detector',
);

/* HIS INCLINE, 2026-12-04: 28 x 9/9/9 on 11-26 and 11-28, then 10/9/9. A rep more, and the card said
   "Stalled 3 sessions at 28: deload to 24", because only the weakest set was compared. */
check(
  'incline 9/9/9, 9/9/9, 10/9/9: a rep gained is not a stall',
  suggest(logged0('2026-12-04', [[28, 10], [28, 9], [28, 9]]), plan({
    type: 'weighted', targetReps: 8, rangeWidth: 2, ladder: [20, 22, 24, 26, 28, 30, 32], today: '2026-12-05',
    recent: [logged0('2026-12-04', [[28, 10], [28, 9], [28, 9]]), session('2026-11-28', 3, 28, 9), session('2026-11-26', 3, 28, 9)],
  })),
  (s) => s.weight === 28 && !/deload/i.test(s.reason),
  '28, no deload (the card said deload to 24)',
);

/* Set counts differ between his sessions, so totals are compared over the same number of sets (the
   fewest of the three), best sets first. A raw total read 10/9 after 9/9/9 as LESS work. */
check(
  'incline 9/9/9, 9/9/9, then 10/9 (one set short): still a rep gained, no deload',
  suggest(logged0('2026-12-04', [[28, 10], [28, 9]]), plan({
    type: 'weighted', targetReps: 8, rangeWidth: 2, ladder: [20, 22, 24, 26, 28, 30, 32], today: '2026-12-05',
    recent: [logged0('2026-12-04', [[28, 10], [28, 9]]), session('2026-11-28', 3, 28, 9), session('2026-11-26', 3, 28, 9)],
  })),
  (s) => s.weight === 28 && !/deload/i.test(s.reason),
  '28, no deload',
);
check(
  '9/9, then 9/9/9 twice: a third set is not a rep gained, still a stall',
  suggest(session('2026-12-04', 3, 28, 9), plan({
    type: 'weighted', targetReps: 8, rangeWidth: 2, ladder: [20, 22, 24, 26, 28, 30, 32], today: '2026-12-05',
    recent: [session('2026-12-04', 3, 28, 9), session('2026-11-28', 3, 28, 9), session('2026-11-26', 2, 28, 9)],
  })),
  (s) => s.weight === 24 && /deload to 24/.test(s.reason),
  '24, deload: no set gained a rep',
);

/* ---- the fell-short fallback lands on a weight that exists ------------------------------------- */

/* HIS ROW, 2026-12-04: 80 x 7/7/7 in 8 to 10. The fallback read September's 70.3 (155 lb typed at
   the old gym) and the card asked for a 70.3 kg barbell. 70 x 10/10/8 on 11-24 is the same rung here. */
const rowHistory = [
  session('2026-12-04', 3, 80, 6),
  logged0('2026-11-24', [[70, 10], [70, 10], [70, 8]]),
  logged0('2026-09-19', [[70.3, 9], [70.3, 8], [70.3, 8]]),
];
check(
  'row 80 x 6/6/6: back to 70 from 11-24, never the converted 70.3',
  suggest(rowHistory[0]!, plan({ type: 'weighted', targetReps: 8, increment: 5, today: '2026-12-05', recent: rowHistory, history: rowHistory })),
  (s) => s.weight === 70 && /Nov 24/.test(s.reason),
  '70 x 8, done for every set on Nov 24',
);

/* HIS HAMMER CURL, same day: 20 x 8/9/9 in 10 to 14. 18.1 (40 lb, September) was offered over the 18 kg
   dumbbell he did 12/12/12 with on 11-24. */
const curlHistory = [
  logged0('2026-12-04', [[20, 7], [20, 8], [20, 8]]),
  session('2026-11-24', 3, 18, 12),
  session('2026-09-01', 3, 18.1, 12),
];
check(
  'hammer curl 20 x 7/8/8: the 18 kg dumbbell, not 18.1',
  suggest(curlHistory[0]!, plan({ type: 'weighted', targetReps: 10, rangeWidth: 4, ladder: [14, 16, 18, 20, 22], today: '2026-12-05', recent: curlHistory, history: curlHistory })),
  (s) => s.weight === 18 && /Nov 24/.test(s.reason),
  '18 x 10, done for every set on Nov 24',
);

/* Only an old converted weight qualifies: it is rounded DOWN to one that exists, never up. */
/* 2026-12-05 adversary. A ladder with no rung at or below an old weight: "round down" returned the
   lowest rung, ABOVE the weight he just failed at, and called it "done for every set". */
check(
  'no rung at or below the old weight: never a heavier one called done',
  suggest(logged0('2026-12-04', [[12.2, 5], [12.2, 5], [12.2, 5]]), plan({
    type: 'weighted', targetReps: 8, increment: 2, ladder: [14, 16, 18, 20, 22], today: '2026-12-05',
    history: [logged0('2026-12-04', [[12.2, 5], [12.2, 5], [12.2, 5]]), session('2026-09-01', 3, 11.3, 8)],
  })),
  (s) => s.weight == null || s.weight <= 12.2,
  'nothing above 12.2 (it said 14 x 8, done for every set on Sep 1)',
);

/* 2026-12-05 adversary. "Made in your last session" returned the raw 60.3 once the proven weight was
   rounded to 60 under it. */
check(
  'last session 60.3x8 x2 then 70.3x5 x3: a weight that exists, never the raw 60.3',
  suggest(logged0('2026-12-04', [[60.3, 8], [60.3, 8], [70.3, 5], [70.3, 5], [70.3, 5]]), plan({
    type: 'weighted', targetReps: 8, increment: 2.5, today: '2026-12-05',
    history: [logged0('2026-12-04', [[60.3, 8], [60.3, 8], [70.3, 5], [70.3, 5], [70.3, 5]]), session('2026-09-10', 3, 60.3, 8)],
  })),
  /* 62.5 once the raw floor is gone: the ~10%-under cap of the same branch (63.3 rounded down). */
  (s) => s.weight != null && Number.isInteger(s.weight / 2.5) && s.weight >= 60 && s.weight <= 70.3,
  'a multiple of 2.5 from 60 to 70.3 (it said 60.3)',
);

check(
  'only September qualifies: 70.3 becomes 70, not 72.5',
  suggest(rowHistory[0]!, plan({ type: 'weighted', targetReps: 8, increment: 2.5, today: '2026-12-05', history: [rowHistory[0]!, rowHistory[2]!] })),
  (s) => s.weight != null && s.weight <= 70.3 && Number.isInteger(s.weight! / 2.5),
  'a multiple of 2.5 at or under 70.3',
);

/* ---- assistance lifts -------------------------------------------------------------------------- */

check(
  'assisted pull-up: hitting the top takes counterweight OFF',
  suggest(session('2026-08-22', 3, 40, 8), plan({
    type: 'weighted', targetReps: 6, increment: 10, assistance: true,
  })),
  (s) => s.weight === 30,
  '30 lb of assistance, down from 40 (it suggested 50, which is easier)',
);

check(
  'assisted pull-up: never below one increment, because zero is a different exercise',
  suggest(session('2026-08-22', 3, 10, 8), plan({
    type: 'weighted', targetReps: 6, increment: 10, assistance: true,
  })),
  (s) => s.weight === 10,
  '10, not 0: an unassisted pull-up is a milestone he reaches on purpose',
);

check(
  'back squat: an ordinary lift still goes UP',
  suggest(session('2026-08-22', 3, 155, 7), plan({ type: 'weighted', targetReps: 5, increment: 5 })),
  (s) => s.weight === 160,
  '160: the assistance flag must not leak into normal lifts',
);

/* ---- the rack, which is a list and not a step size --------------------------------------------- */

/** His rack, as he described it on 2026-08-28. Duplicated here ON PURPOSE rather than imported from
 *  equipment.json: a test that reads the same file as the code under test asserts only that the code
 *  agrees with itself, which is the fault `content/kitchen/validate.mjs` had for a week when it
 *  compared a step's text against a sourceText an agent had typed into the same object. */
const RACK = [10, 12.5, 15, 17.5, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90];

check(
  'dumbbell at 12.5: the next rung is 15, not the 20 that rounding gave',
  suggest(session('2026-08-25', 3, 12.5, 14), plan({
    type: 'weighted', targetReps: 12, increment: 5, ladder: RACK,
  })),
  (s) => s.weight === 15,
  '15, a dumbbell that is on the rack. +5 then round-to-nearest-5 returned 20 and skipped two',
);

check(
  'dumbbell at 17.5: still 2.5 lb steps below 20',
  suggest(session('2026-08-25', 3, 17.5, 14), plan({
    type: 'weighted', targetReps: 12, increment: 5, ladder: RACK,
  })),
  (s) => s.weight === 20,
  '20',
);

check(
  'dumbbell at 20: the step becomes 5 without anything being told it changed',
  suggest(session('2026-08-25', 3, 20, 14), plan({
    type: 'weighted', targetReps: 12, increment: 5, ladder: RACK,
  })),
  (s) => s.weight === 25,
  '25, because 22.5 is not on this rack',
);

check(
  'dumbbell at 90: the answer is 90, not a dumbbell that does not exist',
  suggest(session('2026-08-25', 3, 90, 14), plan({
    type: 'weighted', targetReps: 12, increment: 5, ladder: RACK,
  })),
  (s) => s.weight === 90,
  '90, the heaviest in the building. 95 sends him looking for something that is not there',
);

check(
  'an unsorted rack still answers correctly, because the engine sorts what it is given',
  suggest(session('2026-08-25', 3, 12.5, 14), plan({
    type: 'weighted', targetReps: 12, increment: 5, ladder: [20, 10, 17.5, 15, 12.5],
  })),
  (s) => s.weight === 15,
  '15: read positionally, an unsorted array returns a wrong weight rather than throwing',
);

check(
  'a deload lands ON a rung, and never rounds UPWARD off one',
  suggest(session('2026-08-27', 3, 30, 8), plan({
    type: 'weighted', targetReps: 8, increment: 5, ladder: RACK,
    recent: [session('2026-08-27', 3, 30, 8), session('2026-08-23', 3, 30, 8), session('2026-08-18', 3, 30, 8)],
  })),
  (s) => s.weight === 25,
  '25: 90% of 30 is 27, and the rung at or below it is 25. A deload that rounds up is not one',
);

/* 2026-12-04 audit: on a 2.5 kg step with no rack list, 90% of 10 is 9, which ROUNDED back to 10,
   and the card said "deload to 10" from 10 for as long as the stall lasted. */
check(
  'a stalled 10 kg cable deloads to something lighter, not to 10',
  suggest(session('2026-12-01', 3, 10, 8), plan({
    type: 'weighted', targetReps: 10, increment: 2.5, loadStep: 2.5,
    recent: [session('2026-12-01', 3, 10, 8), session('2026-11-27', 3, 10, 8), session('2026-11-24', 3, 10, 8)],
  })),
  (s) => s.weight === 7.5 && /deload to 7.5/.test(s.reason),
  '7.5: one step under the stalled weight',
);

check(
  'a stall at the bottom rung gives no deload line, since nothing is lighter',
  suggest(session('2026-12-01', 3, 10, 8), plan({
    type: 'weighted', targetReps: 10, increment: 5, ladder: RACK,
    recent: [session('2026-12-01', 3, 10, 8), session('2026-11-27', 3, 10, 8), session('2026-11-24', 3, 10, 8)],
  })),
  (s) => s.weight === 10 && !/deload/i.test(s.reason),
  '10, no "deload to 10"',
);

check(
  'no ladder supplied: the barbell and the cable stacks are untouched',
  suggest(session('2026-08-22', 3, 155, 7), plan({ type: 'weighted', targetReps: 5, increment: 5 })),
  (s) => s.weight === 160,
  '160, the same answer as before the ladder existed',
);

check(
  'a 2.5 lb cable stack with no ladder still steps by 2.5',
  suggest(session('2026-08-22', 3, 80, 14), plan({ type: 'weighted', targetReps: 12, increment: 2.5 })),
  (s) => s.weight === 82.5,
  '82.5: the pin positions the single increment already describes correctly',
);

/* ---- a rep count a person set, which the engine may not move ----------------------------------- */

check(
  'box jump: a fixed rep count holds at 3 even though his log says 10',
  suggest(session('2026-08-27', 3, null, 10), plan({ type: 'bodyweight', targetReps: 3, fixedReps: true })),
  (s) => s.reps === 3,
  '3. The "never suggest fewer than he did" floor is the right rule everywhere except here, where '
  + 'his 10 is the thing being corrected: "I never knew 3 reps was a thing"',
);

/* WAS "the card says WHY it is three", asserting the reason named sets and speed. The four-kinds rule
 * in AGENTS.md (2026-09-15) cut the why off the card: it is a method explanation, and the block `why`
 * and the comment in progression.ts carry it. The card states the count and its unit. */
check(
  'box jump: the card states the count and nothing else',
  suggest(session('2026-08-27', 3, null, 10), plan({ type: 'bodyweight', targetReps: 3, fixedReps: true })),
  (s) => s.reason === '3 a set.',
  '"3 a set." (it carried a sentence about leaving the floor fast)',
);

check(
  'lateral bound: a per-side prescription says per side, and does not report half the work',
  suggest(session('2026-08-18', 3, null, 6), plan({
    type: 'bodyweight', targetReps: 4, fixedReps: true, repSuffix: '/side',
  })),
  (s) => /4\/side/.test(s.reason) && !/4 a set/.test(s.reason),
  '"4/side", not "4 a set". The card said 4 a set under a prescription reading 3x4/side',
);

check(
  'box jump: no suffix, so the sentence stays the plain one',
  suggest(session('2026-08-27', 3, null, 10), plan({ type: 'bodyweight', targetReps: 3, fixedReps: true })),
  (s) => /3 a set/.test(s.reason),
  '"3 a set": the unit fix must not leave a dangling suffix on a lift that has none',
);

check(
  'box jump: a long logging gap does not turn it into a probe either',
  suggest(session('2026-06-01', 3, null, 10), plan({
    type: 'bodyweight', targetReps: 3, fixedReps: true, today: '2026-08-29',
  })),
  (s) => s.reps === 3,
  '3: the gap probe adds a rep, which is the same defect arriving by another branch',
);

check(
  'a bodyweight lift WITHOUT the flag still progresses on reps',
  suggest(session('2026-08-25', 3, null, 9), plan({ type: 'bodyweight', targetReps: 8 })),
  (s) => s.reps === 10,
  '10: the flag must not leak into the pushup',
);

/* ---- the rung the rep range cannot earn ------------------------------------------------------- */
/* HIS REAL LIFT. `a/db-lateral-raise` at 20 lb, window 12 to 20. Epley: 20 * (1 + 20/30) = 33.3
 * banked; the next dumbbell, 25 lb, demands 25 * (1 + 12/30) = 35.0. Margin -1.7, so topping the
 * range does not earn the jump. check-ladder.mjs exited 1 on this for six of the seven days to
 * 2026-09-04 and its warning went to a log file nobody opens. The fix it suggested, rangeWidth 11,
 * is refused by content/gym/validate.mjs, so the two gates in this repo disagreed and the lift sat
 * broken between them.
 *
 * Both directions are tested: the hold must fire on the FIRST time he tops the range and must get
 * out of the way on the second, or it is a lift that can never go up at all. */

check(
  'lateral raise at 20: the first time he tops the range, hold rather than promote',
  suggest(session('2026-09-03', 3, 20, 20), plan({
    type: 'weighted', targetReps: 12, rangeWidth: 8, increment: 5, ladder: RACK,
    recent: [session('2026-09-03', 3, 20, 20), session('2026-08-30', 3, 20, 16)],
  })),
  (s) => s.weight === 20 && s.reps === 20 && s.reason === 'Do 20 at 20 once more, then 25.',
  '20 lb again at 20 reps, worded as the instruction only: "Do 20 at 20 once more, then 25."',
);

check(
  'lateral raise at 20: the SECOND session at the top does take the jump',
  suggest(session('2026-09-05', 3, 20, 20), plan({
    type: 'weighted', targetReps: 12, rangeWidth: 8, increment: 5, ladder: RACK,
    recent: [session('2026-09-05', 3, 20, 20), session('2026-09-03', 3, 20, 20)],
  })),
  (s) => s.weight === 25,
  '25: a gate watched refusing and never watched permitting is a gate that refuses everything',
);

check(
  'the hold does not touch a lift whose ladder already closes',
  suggest(session('2026-09-03', 3, 185, 7), plan({
    type: 'weighted', targetReps: 5, increment: 5,
    recent: [session('2026-09-03', 3, 185, 7), session('2026-08-30', 3, 185, 5)],
  })),
  (s) => s.weight === 190,
  '190: at 185 lb a 5 lb step is 2.7%, banked 228 against demanded 222. Every barbell lift on the '
    + 'page is in this state and none of them should feel this rule',
);

check(
  'an assisted lift is exempt, because its number goes DOWN',
  suggest(session('2026-09-03', 3, 40, 10), plan({
    type: 'weighted', targetReps: 8, increment: 10, assistance: true, ladder: RACK,
    recent: [session('2026-09-03', 3, 40, 10), session('2026-08-30', 3, 40, 8)],
  })),
  (s) => s.weight != null && s.weight < 40,
  'less counterweight than 40: "the next rung demands a bigger max" is the wrong question on a '
    + 'machine where progress means the number falls',
);

/* ---- the long-gap probe must not climb from a weight he could not make the range at ------------ */
/* HIS REAL BENCH, read off the live plan route on 2026-09-06: last logged 2026-08-04 as 185x3, 185x3,
 * 165x8, range 6 to 10, 33 days ago. The old branch printed "probe: 185 up one step to 190" for six
 * reps. Both directions: the hold must fire here, and a gap after a session INSIDE the range must
 * still probe upward, or the probe is gone. */

check(
  'bench after 33 days, working weight below the range: start where he last made the range, not a step above',
  suggest({ date: '2026-08-04', sets: [{ weight: 185, reps: 3 }, { weight: 185, reps: 3 }, { weight: 165, reps: 8 }] },
    plan({ type: 'weighted', targetReps: 6, rangeWidth: 4, increment: 5, today: '2026-09-06' })),
  (s) => s.weight === 145 && s.reps === 6,
  '145 x 6: about 10% under 165, the heaviest weight he hit six or more at (easy return, 2026-11-18). The card once said 190 x 6 above a 185 x 3',
);

/* THE UPWARD PROBE WAS REMOVED ON 2026-10-04, on his 2026-09-01 ruling (form over heavier). This case
   used to assert the step up; it now asserts the hold, and the next one is his real press. */
/* EASY RETURN since 2026-11-18, his ruling after five weeks off ("Easy return, 2 weeks"): about 10%
   under where he was, rounded DOWN to a weight that exists, and at least one step under it. */
check(
  'a long gap after a session inside the range starts about 10% under where he was, never above',
  suggest(session('2026-08-04', 3, 165, 8), plan({ type: 'weighted', targetReps: 6, rangeWidth: 4, increment: 5, today: '2026-09-06' })),
  (s) => s.weight === 145 && s.reps === 6,
  '145 x 6: 165 x 0.9 = 148.5, floored to the 5 lb step',
);

/* 2026-12-06 card read: "start at 24, 12% under 27.2, where you were". 27.2 kg is 60 lb from the old
   gym, a weight that does not exist at this one; the reason names it as "about 27". */
check(
  'a gap after an old-gym lb weight names it rounded, never 27.2',
  suggest(session('2026-09-03', 3, 27.2, 9), plan({ type: 'weighted', targetReps: 8, rangeWidth: 2, increment: 2, today: '2026-12-06' })),
  (s) => /under about 27, where you were/.test(s.reason ?? '') && !/27\.2/.test(s.reason ?? ''),
  'about 27',
);

check(
  'standing DB press, 32 days after 60x9/9: the card offers a rung under 60, never 65',
  suggest({ date: '2026-09-03', sets: [{ weight: 60, reps: 9 }, { weight: 60, reps: 9 }] },
    plan({ type: 'weighted', targetReps: 8, rangeWidth: 4, today: '2026-10-05', ladder: [10, 12.5, 15, 17.5, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90] })),
  (s) => s.weight === 50,
  '50: 60 x 0.9 = 54, the rack rung at or below is 50',
);

/* ---- kg, Smart Fit Pizarro, 2026-11-18 ----------------------------------------------------------- */
/* His real RDL: 185 lb on 2026-10-12, stored as 83.9 kg after the conversion. With 2.5 kg plates the
   easy return is 75, and a converted odd number must never round back UP to where he was. */
check(
  'kg barbell after 37 days: 83.9 (his 185 lb) starts at 75 on 2.5 kg plates',
  suggest(session('2026-10-12', 3, 83.9, 6), plan({ type: 'weighted', targetReps: 6, rangeWidth: 2, loadStep: 2.5, today: '2026-11-18' })),
  (s) => s.weight === 75 && s.reps === 6,
  '75 x 6',
);
check(
  'kg dumbbell after 37 days: 15.9 (his 35 lb curl) starts at 14 on a 2 kg rack',
  suggest(session('2026-10-12', 3, 15.9, 8), plan({ type: 'weighted', targetReps: 8, rangeWidth: 4, loadStep: 2.5, today: '2026-11-18', ladder: [2, 4, 6, 8, 10, 12, 14, 16, 18, 20] })),
  (s) => s.weight === 14,
  '14',
);
check(
  'kg barbell progression steps by 2.5, not 5',
  suggest(session('2026-11-20', 3, 60, 8), plan({ type: 'weighted', targetReps: 6, rangeWidth: 2, loadStep: 2.5, today: '2026-11-23' })),
  (s) => s.weight === 62.5,
  '62.5 after 60 x 8/8/8 in a 6 to 8 range',
);
/* THE SENTENCE, not just the number: the adversary review of 2026-11-18 found "+2.5 lb" on a kg card
   and "about 10% under 6" on a drop the 2 kg rack made 33%. Both passed every number-only check. */
check(
  'a kg step-up card says kg, never lb',
  suggest(session('2026-11-20', 3, 60, 8), plan({ type: 'weighted', targetReps: 6, rangeWidth: 2, loadStep: 2.5, unit: 'kg', today: '2026-11-23' })),
  (s) => /\+2\.5 kg\./.test(s.reason) && !/\blb\b/.test(s.reason),
  '"up to 62.5, +2.5 kg."',
);
check(
  'the easy-return sentence states the real drop',
  suggest(session('2026-10-12', 3, 6, 12), plan({ type: 'weighted', targetReps: 12, rangeWidth: 6, loadStep: 2.5, unit: 'kg', today: '2026-11-18', ladder: [2, 4, 6, 8, 10] })),
  (s) => s.weight === 4 && /33% under 6/.test(s.reason),
  '4, "33% under 6"',
);
check(
  'bodyweight after a long gap aims at the old best, no +1 probe',
  suggest(session('2026-10-12', 3, null, 10), plan({ type: 'bodyweight', targetReps: 10, rangeWidth: 2, today: '2026-11-18' })),
  (s) => s.reps === 10,
  '10',
);
check(
  'a counterweight after a long gap gets MORE help, about 10%',
  suggest(session('2026-10-12', 3, 18.1, 6), plan({ type: 'weighted', targetReps: 6, rangeWidth: 2, loadStep: 2.5, assistance: true, today: '2026-11-18' })),
  (s) => s.weight === 20,
  '20 (18.1 x 1.1 = 19.9, up to the next 2.5)',
);

/* ---- the working weight of a ramp ---------------------------------------------------------------- */
/* HIS REAL BENCH, 2026-10-03: 135x12, 155x9, 175x5, range 6 to 10. Every weight once, so the old
   heavier tie-break made 175 the working weight and the card asked for 175 x 6, his estimated max. */
const OCT3_BENCH: LastSession = { date: '2026-10-03', sets: [{ weight: 135, reps: 12 }, { weight: 155, reps: 9 }, { weight: 175, reps: 5 }] };
/* WAS 155 x 10, locked 2026-10-04 and changed by the coach review the same night: 155 was ONE set, so
   "155 x 10" asked for three sets of a weight he had done once, for 9. With no history the card still
   holds 155 (next case); with his real history it offers a weight done for three sets (the one after). */
check(
  'bench 135x12, 155x9, 175x5 with no older history: the working weight is 155, not the single top set',
  suggest(OCT3_BENCH, plan({ type: 'weighted', targetReps: 6, rangeWidth: 4, increment: 5, today: '2026-10-05', recent: [OCT3_BENCH] })),
  (s) => s.weight === 155,
  '155: never the 175 single (it printed 175 x 6)',
);
const BENCH_HISTORY: LastSession[] = [
  OCT3_BENCH,
  logged0('2026-09-23', [[135, 10], [135, 10], [135, 12]]),
  logged0('2026-09-06', [[165, 5], [165, 8], [165, 7]]),
];
check(
  'bench ramp with his real history: a target he has done for three sets, not 155 x 10 x 3',
  suggest(OCT3_BENCH, plan({ type: 'weighted', targetReps: 6, rangeWidth: 4, increment: 5, today: '2026-10-06', recent: BENCH_HISTORY, history: BENCH_HISTORY })),
  (s) => s.weight === 135 && s.reps === 10,
  '135 x 10, his 2026-09-23 sets of 10, 10 and 12 (165 on 09-06 was 5, 8, 7: only two sets of 6+)',
);

check(
  'a weight done for two sets still beats a heavier single set',
  suggest({ date: '2026-10-03', sets: [{ weight: 155, reps: 8 }, { weight: 155, reps: 7 }, { weight: 175, reps: 6 }] },
    plan({ type: 'weighted', targetReps: 6, rangeWidth: 4, increment: 5, today: '2026-10-05' })),
  (s) => s.weight === 155,
  '155: two sets at 155 are the work, one set at 175 is a top single',
);

check(
  'a ramp where nothing reached the range keeps the heaviest',
  suggest({ date: '2026-10-03', sets: [{ weight: 165, reps: 5 }, { weight: 185, reps: 3 }] },
    plan({ type: 'weighted', targetReps: 6, rangeWidth: 4, increment: 5, today: '2026-10-05' })),
  (s) => s.weight === 185,
  '185 held, the old behaviour where no set made the range',
);

/* ---- the first weight of a lift he has never logged ---------------------------------------------- */
check(
  'a slot with a first weight shows it the first time',
  suggest(null, plan({ type: 'weighted', targetReps: 10, firstWeight: { weight: 70, say: 'First time: 70 lb.' } })),
  (s) => s.weight === 70 && s.reps === 10 && s.reason === 'First time: 70 lb.',
  '70 x 10 with the slot\'s own sentence',
);

check(
  'a first weight is ignored once there is history',
  suggest(session('2026-10-01', 3, 80, 10), plan({ type: 'weighted', targetReps: 10, rangeWidth: 4, today: '2026-10-05', firstWeight: { weight: 70, say: 'First time: 70 lb.' } })),
  (s) => s.weight === 80,
  '80, his own log',
);

check(
  'a first-time hold does not ask for a weight',
  suggest(null, plan({ type: 'timed', targetReps: 30 })),
  (s) => s.weight === null && s.reps === 30 && !/weight/.test(s.reason),
  'the seconds, no weight in the sentence',
);

check(
  'a first-time bodyweight lift does not ask for a weight',
  suggest(null, plan({ type: 'bodyweight', targetReps: 6 })),
  (s) => s.weight === null && s.reps === 6 && !/weight/.test(s.reason),
  'the reps, no weight in the sentence',
);

/* ---- the 2026-09-27 audit, run against this engine with edge cases -------------------------------
 * Each case is the audit's own input. Where the fix lives outside the engine (the assisted flag, the
 * cable increment) the case supplies what the plan route now derives and asserts what the engine does
 * with it. */

const DB = [5, 7.5, 10, 12.5, 15, 17.5, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90];
const logged = (date: string, rows: [number | null, number][]): LastSession =>
  ({ date, sets: rows.map(([weight, reps]) => ({ weight, reps })) });
const TODAY = '2026-09-27';

check(
  'a weighted lift logged with no weight asks for the weight, not "at null"',
  suggest(logged('2026-09-20', [[null, 8], [null, 8], [null, 8]]), { targetReps: 8, rangeWidth: 2, today: TODAY, recent: [] }),
  (s) => s.weight === null && s.reason === 'First time: log your working weight.',
  '"First time: log your working weight." (it printed "Got 8/8/8 at null: hold, build to 10")',
);

check(
  'a weighted lift with no weight after a long gap does not say "Start at 0"',
  suggest(logged('2026-08-01', [[null, 8], [null, 8]]), { targetReps: 8, today: TODAY, recent: [] }),
  (s) => s.weight === null && s.reason === 'First time: log your working weight.',
  'the first-time line (it printed "Start at 0")',
);

check(
  'a weight of 0 on a weighted lift is no weight',
  suggest(logged('2026-08-01', [[0, 10], [0, 10]]), { targetReps: 8, today: TODAY, recent: [] }),
  (s) => s.weight === null && /First time/.test(s.reason),
  'the first-time line, not a probe from 0',
);

check(
  'the heaviest dumbbell at the top of the range holds at the top, never fewer reps at the same weight',
  suggest(logged('2026-09-20', [[90, 20], [90, 20], [90, 20]]), {
    targetReps: 12, rangeWidth: 8, ladder: DB, today: TODAY,
    recent: [logged('2026-09-20', [[90, 20], [90, 20], [90, 20]]), logged('2026-09-13', [[90, 20], [90, 20]])],
  }),
  (s) => s.weight === 90 && s.reps === 20 && !/up to/.test(s.reason),
  '90 x 20, held (it printed "up to 90, the top of the rack" with reps back to 12)',
);

check(
  'an assisted lift never deloads, because less counterweight is harder',
  suggest(logged('2026-09-20', [[40, 6], [40, 6], [40, 6]]), {
    targetReps: 6, rangeWidth: 2, assistance: true, today: TODAY,
    recent: [logged('2026-09-20', [[40, 6], [40, 6], [40, 6]]), logged('2026-09-16', [[40, 6], [40, 6]]), logged('2026-09-12', [[40, 7], [40, 6]])],
  }),
  (s) => s.weight === 40 && !/deload/i.test(s.reason),
  '40, hold and build (a "deload" to 35 is a HARDER set on this machine)',
);

check(
  'the lightest counterweight holds, and never says "take 0 lb off"',
  suggest(logged('2026-09-20', [[10, 8], [10, 8], [10, 8]]), {
    targetReps: 6, rangeWidth: 2, assistance: true, increment: 10, today: TODAY,
    recent: [logged('2026-09-20', [[10, 8], [10, 8], [10, 8]])],
  }),
  (s) => s.weight === 10 && s.reps === 8 && !/take 0/.test(s.reason),
  '10 x 8, held',
);

check(
  'a logged warm-up set does not drag the suggestion down to it',
  suggest(logged('2026-09-20', [[95, 5], [135, 8]]), { targetReps: 8, rangeWidth: 2, today: TODAY, recent: [] }),
  (s) => s.weight === 135,
  '135, the work weight (a tie went to the lighter 95)',
);

check(
  'a stall in older sessions does not deload a lift he has since moved up on',
  suggest(logged('2026-09-24', [[125, 8]]), {
    targetReps: 8, rangeWidth: 4, today: TODAY,
    recent: [logged('2026-09-24', [[125, 8]]), logged('2026-09-20', [[115, 8], [115, 8]]), logged('2026-09-16', [[115, 8], [115, 8]]), logged('2026-09-12', [[115, 9], [115, 8]])],
  }),
  (s) => s.weight === 125 && !/deload/i.test(s.reason),
  '125, hold (it said deload to 105 the week he moved to 125)',
);

check(
  'a timed hold steps by 5 seconds and is not told to add a rep',
  suggest(logged('2026-09-20', [[null, 20], [null, 25]]), { targetReps: 30, type: 'timed', repSuffix: 's/side', today: TODAY, recent: [] }),
  (s) => s.reps === 25 && !/rep/.test(s.reason) && /5 s/.test(s.reason),
  '25 s, "add 5 s" (it said "add a rep" and asked for 21)',
);

check(
  'a bodyweight lift below the range still adds one rep',
  suggest(logged('2026-09-20', [[null, 3], [null, 4]]), { targetReps: 10, type: 'bodyweight', today: TODAY, recent: [] }),
  (s) => s.reps === 4 && /add a rep/.test(s.reason),
  '4, one above his worst set',
);

check(
  'a working weight he could not make the range at is never stepped up',
  suggest(logged('2026-09-20', [[185, 3], [185, 3], [165, 8]]), { targetReps: 6, rangeWidth: 4, today: TODAY, recent: [] }),
  (s) => s.weight != null && s.weight <= 185,
  '185 or less: he made 3 reps there',
);

check(
  'a cable stack given its 2.5 lb step moves by 2.5',
  suggest(logged('2026-09-20', [[102.5, 10], [102.5, 10], [102.5, 10]]), {
    targetReps: 8, rangeWidth: 2, increment: 2.5, today: TODAY,
    recent: [logged('2026-09-20', [[102.5, 10], [102.5, 10], [102.5, 10]]), logged('2026-09-13', [[102.5, 10], [102.5, 10]])],
  }),
  (s) => s.weight === 105,
  '105 (with the default 5 it asked for 110, a pin two steps up)',
);

/* ---- one more rep than his TYPICAL set, 2026-10-04, on his real rows ------------------------------
 * The engine asked for the TOP of the range after any in-range session: 8/8/8 on the pulldown in an
 * 8 to 12 range became 12, and 6/6/5 on the row became 8. It then asked for his best set plus one;
 * since the coach review the same night it asks for the MEDIAN working set plus one, capped at the
 * top, and a session with two or more sets under the range goes back to a weight he has done. */
const ON = '2026-10-05';
check(
  'pulldown 180 x 8/8/8 in 8 to 12 asks 180 x 9, not 12',
  suggest(logged('2026-09-28', [[180, 8], [180, 8], [180, 8]]), { targetReps: 8, rangeWidth: 4, increment: 2.5, today: ON, recent: [logged('2026-09-28', [[180, 8], [180, 8], [180, 8]])] }),
  (s) => s.weight === 180 && s.reps === 9,
  '180 x 9',
);
check(
  'row 175 x 6/6/5 in 8 to 10 with no older history: hold 175, median plus one',
  suggest(logged('2026-10-03', [[175, 6], [175, 6], [175, 5]]), { targetReps: 8, rangeWidth: 2, today: ON, recent: [logged('2026-10-03', [[175, 6], [175, 6], [175, 5]])] }),
  (s) => s.weight === 175 && s.reps === 7,
  '175 x 7',
);
/* HIS REAL ROW, the eight sessions the plan route reads before 2026-10-06 (gym_set, read 2026-10-04). */
const ROW_HISTORY: LastSession[] = [
  logged('2026-10-03', [[175, 6], [175, 6], [175, 5]]),
  logged('2026-09-23', [[135, 10], [155, 10]]),
  logged('2026-09-19', [[155, 9], [155, 8], [155, 8]]),
  logged('2026-09-10', [[135, 10], [155, 8], [155, 8]]),
  logged('2026-09-06', [[135, 10], [135, 10], [155, 8]]),
  logged('2026-08-25', [[170, 8], [170, 8], [170, 8], [170, 7]]),
  logged('2026-08-19', [[170, 8], [170, 7], [170, 7]]),
  logged('2026-08-15', [[165, 8], [165, 8], [165, 8]]),
];
check(
  'row 175 x 6/6/5 with his real history: back to 170 x 8, done 8/8/8 on Aug 25',
  suggest(ROW_HISTORY[0]!, { targetReps: 8, rangeWidth: 2, today: '2026-10-06', recent: ROW_HISTORY.slice(0, 3), history: ROW_HISTORY }),
  (s) => s.weight === 170 && s.reps === 8 && /Aug 25/.test(s.reason),
  '170 x 8, naming Aug 25',
);
check(
  'a shortfall never offers a weight ABOVE the one he fell short at',
  suggest(logged('2026-10-03', [[165, 6], [165, 6], [165, 5]]), {
    targetReps: 8, rangeWidth: 2, today: '2026-10-06',
    history: [logged('2026-10-03', [[165, 6], [165, 6], [165, 5]]), logged('2026-08-25', [[170, 8], [170, 8], [170, 8]]), logged('2026-08-15', [[160, 8], [160, 8], [160, 8]])],
  }),
  (s) => s.weight === 160 && s.reps === 8,
  '160 x 8: 170 x 8 x 3 is in the history but heavier than the 165 he just missed',
);
check(
  'one set under the range is not a shortfall: hold and build',
  suggest(logged('2026-10-03', [[175, 8], [175, 8], [175, 6]]), { targetReps: 8, rangeWidth: 2, today: ON, history: ROW_HISTORY }),
  (s) => s.weight === 175 && s.reps === 9,
  '175 x 9 (median 8, plus one)',
);
check(
  'assisted pull-up shortfall goes to MORE assistance he has done, never less',
  suggest(logged('2026-10-01', [[40, 4], [40, 4], [40, 4]]), {
    targetReps: 6, rangeWidth: 4, increment: 10, assistance: true, today: '2026-10-06',
    history: [logged('2026-10-01', [[40, 6], [40, 5], [40, 5]]), logged('2026-09-20', [[30, 6], [30, 6]]), logged('2026-09-10', [[50, 7], [50, 6], [50, 6]])],
  }),
  (s) => s.weight === 50 && s.reps === 6,
  '50 x 6: 30 lb is less help (harder) and was two sets only',
);
check(
  'curl 35 x 8/8/8 in 10 to 15, his real history: 35 x 10, naming the most recent date he did it',
  suggest(logged('2026-10-01', [[35, 8], [35, 8], [35, 8]]), {
    targetReps: 10, rangeWidth: 5, ladder: DB, today: '2026-10-09',
    history: [
      logged('2026-10-01', [[35, 8], [35, 8], [35, 8]]),
      logged('2026-09-28', [[35, 10], [35, 10], [35, 10]]),
      logged('2026-09-21', [[40, 10], [40, 10]]),
      logged('2026-09-15', [[40, 12], [40, 11], [40, 11]]),
      logged('2026-09-08', [[35, 12], [35, 12], [35, 11]]),
    ],
  }),
  (s) => s.weight === 35 && s.reps === 10 && /Sep 28/.test(s.reason),
  '35 x 10, Sep 28 (40 x 12/11/11 is heavier than the 35 he just missed, so it is not offered)',
);
check(
  'median, not best: 8/9/12 in 8 to 12 asks 10, not the 12 the best set would cap at',
  suggest(logged('2026-10-03', [[100, 12], [100, 9], [100, 8]]), { targetReps: 8, rangeWidth: 4, increment: 2.5, today: ON }),
  (s) => s.weight === 100 && s.reps === 10,
  '100 x 10',
);

/* ---- first-try calibration and fast catch-up, 2026-10-04 (coach review) ---------------------------
 * The Smith hip thrust starts at 70 lb of plates off a June glute bridge and the step-up at 30 lb off
 * a lunge. One 5 lb step a session would take months to reach a weight he already does for 20. */
check(
  'hip thrust 70 x 25/25/24 in 10 to 14: the next weight from his estimated max, not one step',
  suggest(logged('2026-10-05', [[70, 25], [70, 25], [70, 24]]), { targetReps: 10, rangeWidth: 4, today: '2026-10-09', recent: [logged('2026-10-05', [[70, 25], [70, 25], [70, 24]])] }),
  (s) => s.weight === 85 && s.reps === 10,
  '85 x 10: Epley off 24 reps is 126, solved for 14 reps is 85.9, rounded DOWN to 85',
);
check(
  'step-up 30 x 25/25/25 in 8 to 12 on the dumbbell rack: lands on a rack weight, rounded down',
  suggest(logged('2026-10-05', [[30, 25], [30, 25], [30, 25]]), { targetReps: 8, rangeWidth: 4, ladder: DB, today: '2026-10-09', recent: [logged('2026-10-05', [[30, 25], [30, 25], [30, 25]])] }),
  (s) => s.weight === 35 && s.reps === 8,
  '35 x 8: the estimate is 39.3, and 40 would be rounding up',
);
check(
  'two over the top is not a catch-up: one step, as before',
  suggest(logged('2026-10-05', [[70, 16], [70, 16], [70, 16]]), { targetReps: 10, rangeWidth: 4, today: '2026-10-09', recent: [logged('2026-10-05', [[70, 16], [70, 16], [70, 16]])] }),
  (s) => s.weight === 75 && s.reps === 10,
  '75 x 10',
);
check(
  'a catch-up on a cable stack rounds down to its 2.5 lb pin',
  suggest(logged('2026-10-05', [[50, 20], [50, 20], [50, 20]]), { targetReps: 10, rangeWidth: 4, increment: 2.5, today: '2026-10-09' }),
  (s) => s.weight === 55 && s.reps === 10,
  '55 x 10: Epley 83.3, solved for 14 is 56.8, the pin at or below is 55',
);
check(
  'a first-try ramp that worked up to a set of 10 keeps the top set, not a warm-up',
  suggest(logged('2026-10-05', [[70, 10], [90, 10], [115, 10]]), { targetReps: 10, rangeWidth: 4, today: '2026-10-09', recent: [logged('2026-10-05', [[70, 10], [90, 10], [115, 10]])] }),
  (s) => s.weight === 115 && s.reps === 11,
  '115 x 11',
);

/* ---- timed holds grow, rangeWidth 15 (seconds), 2026-10-04 ------------------------------------- */
check(
  'Copenhagen plank 20 s/side with a 15 s window: 23 and 20 asks 25, not the old cap of 22',
  suggest(logged('2026-10-01', [[null, 23], [null, 20]]), { type: 'timed', targetReps: 20, rangeWidth: 15, today: '2026-10-08' }),
  (s) => s.reps === 25,
  '25 s',
);
check(
  'reverse fly 15 x 15/15/15 in 12 to 20 asks 15 x 16, not 20',
  suggest(logged('2026-10-03', [[15, 15], [15, 15], [15, 15]]), { targetReps: 12, rangeWidth: 8, ladder: DB, today: ON, recent: [logged('2026-10-03', [[15, 15], [15, 15], [15, 15]])] }),
  (s) => s.weight === 15 && s.reps === 16,
  '15 x 16',
);
check(
  'lateral raise 17.5 x 17/17/20 in 12 to 20 asks 17.5 x 18, the typical set plus one',
  suggest(logged('2026-10-03', [[17.5, 17], [17.5, 17], [17.5, 20]]), { targetReps: 12, rangeWidth: 8, ladder: DB, today: ON, recent: [logged('2026-10-03', [[17.5, 17], [17.5, 17], [17.5, 20]])] }),
  (s) => s.weight === 17.5 && s.reps === 18,
  '17.5 x 18 (median 17 plus one; the best-set rule asked 20 of every set)',
);
check(
  'reps never pass the top of the range',
  suggest(logged('2026-10-03', [[17.5, 20], [17.5, 20], [17.5, 19]]), { targetReps: 12, rangeWidth: 8, ladder: DB, today: ON }),
  (s) => s.weight === 17.5 && s.reps === 20,
  '17.5 x 20, capped',
);
check(
  'every set at the top still moves the weight up',
  suggest(logged('2026-10-03', [[180, 12], [180, 12], [180, 12]]), { targetReps: 8, rangeWidth: 4, increment: 2.5, today: ON }),
  (s) => s.weight === 182.5 && s.reps === 8,
  '182.5 x 8',
);

/* ---- a heavy day must not send the card back 20 to 30% (2026-12-03 audit) ----------------------- */
/* HIS REAL RDL, Pizarro, kg. 12-03 in the app: 80x8, 90x5, 90x6. Two sets under 8 sent the engine
   looking for a weight done for every set in the window, and it found 09-08 (61.2): the card said
   61.2 x 8, 23% under the 80 x 8 he made that morning. It may not fall below the heaviest weight he
   made the bottom of the range at in the last session. */
const RDL_1203 = logged0('2026-12-03', [[80, 8], [90, 5], [90, 6]]);
const RDL_HIST: LastSession[] = [
  RDL_1203,
  logged0('2026-11-23', [[60, 10], [70, 7], [75, 7]]),
  logged0('2026-09-08', [[61.2, 12], [74.8, 8], [74.8, 8]]),
];
check(
  'RDL 80x8 90x5 90x6: back to the 80 he made for 8, never the 61.2 of September',
  suggest(RDL_1203, plan({ type: 'weighted', targetReps: 8, rangeWidth: 2, increment: 2.5, today: '2026-12-04', recent: RDL_HIST, history: RDL_HIST })),
  (s) => s.weight === 80 && s.reps === 8,
  '80 x 8',
);
/* The overshoot side: a session with NO set at the bottom of the range still falls back, but by about
   10% at most, never to a weight from months ago. His OHP 12-03: 70x5 x3 against 6 to 8. */
/* 4/4/4 since 2026-12-20 (his note said 70x5x3, one short, which now holds 70). */
const OHP_1203 = logged0('2026-12-03', [[70, 4], [70, 4], [70, 4]]);
const OHP_HIST: LastSession[] = [OHP_1203, logged0('2026-11-27', [[50, 5], [50, 5], [50, 5]]), logged0('2026-08-04', [[47.6, 6], [47.6, 6], [47.6, 6]])];
check(
  'OHP 70x5 x3, range 6-8: within about 10% of 70, not the 47.6 of August',
  suggest(OHP_1203, plan({ type: 'weighted', targetReps: 6, rangeWidth: 2, increment: 2.5, today: '2026-12-04', recent: OHP_HIST, history: OHP_HIST })),
  (s) => s.weight != null && s.weight >= 62.5 && s.weight < 70 && s.reps === 6,
  '62.5 to 67.5 x 6',
);
/* A ramp whose heavier sets miss the bottom by one rep is a climb, not a warm-up: 11-23 RDL 60x10,
   70x7, 75x7 read as "hit 10 at 60: up to 62.5", 17% under his top set. */
const RDL_1123 = logged0('2026-11-23', [[60, 10], [70, 7], [75, 7]]);
check(
  'RDL 60x10 70x7 75x7: the working weight is 75, one rep short twice',
  suggest(RDL_1123, plan({ type: 'weighted', targetReps: 8, rangeWidth: 2, increment: 2.5, today: '2026-11-26', recent: [RDL_1123], history: [RDL_1123] })),
  (s) => s.weight === 75,
  '75 (hold, build to 8)',
);

/* THE OVERSHOOT SIDE, from the 2026-12-03 adversary: each of these was asked too heavy by the first
   version of the three rules above. */
const older = logged0('2026-11-01', [[70, 8], [70, 8], [70, 8]]);
const MISS = logged0('2026-12-03', [[100, 3], [100, 2], [100, 2]]);
check(
  'a big miss (100x3/2/2, range 8-10) never asks more than his best set supports for 8',
  suggest(MISS, plan({ type: 'weighted', targetReps: 8, rangeWidth: 2, increment: 2.5, today: '2026-12-04', recent: [MISS, older], history: [MISS, older] })),
  (s) => s.weight != null && s.weight <= 87.5,
  '87.5 or less (100 x 3 is a max of about 110; 90 x 8 needs 114)',
);
const FAILED_AT = logged0('2026-12-03', [[80, 8], [80, 5], [80, 4]]);
check(
  '80x8, 80x5, 80x4: one good set at a weight he then failed is not a floor',
  suggest(FAILED_AT, plan({ type: 'weighted', targetReps: 8, rangeWidth: 2, increment: 2.5, today: '2026-12-04', recent: [FAILED_AT, older], history: [FAILED_AT, older] })),
  (s) => s.weight != null && s.weight < 80,
  'under 80',
);
const WARMUP = logged0('2026-12-03', [[20, 15], [40, 5], [60, 5]]);
check(
  '20x15, 40x5, 60x5 (range 6-8): a warm-up ramp, never 60 x 6',
  suggest(WARMUP, plan({ type: 'weighted', targetReps: 6, rangeWidth: 2, increment: 2.5, today: '2026-12-04', recent: [WARMUP], history: [WARMUP] })),
  (s) => s.weight != null && s.weight < 60,
  'under 60',
);
const SPIKE = logged0('2026-12-03', [[60, 8], [100, 7], [70, 7]]);
check(
  '60x8, 100x7, 70x7: one heavy set is not the working weight',
  suggest(SPIKE, plan({ type: 'weighted', targetReps: 8, rangeWidth: 2, increment: 2.5, today: '2026-12-04', recent: [SPIKE], history: [SPIKE] })),
  (s) => s.weight != null && s.weight < 100,
  'under 100',
);

/* ---- ONE REP SHORT AND CLIMBING HOLDS THE WEIGHT (2026-12-20 audit of every ask since 11-18) ---- */
const HAMMER_1216 = logged0('2026-12-16', [[20, 9], [20, 9], [20, 9]]);
const HAMMER_HIST: LastSession[] = [HAMMER_1216, logged0('2026-12-04', [[20, 8], [20, 9], [20, 9]]), session('2026-11-24', 3, 18, 12)];
check(
  'hammer 20 x 9/9/9 in 10 to 14, up from 8/9/9: hold 20, ask 10 (he ignored the old 18 x 10)',
  suggest(HAMMER_1216, plan({ type: 'weighted', targetReps: 10, rangeWidth: 4, ladder: [14, 16, 18, 20, 22], today: '2026-12-21', recent: HAMMER_HIST, history: HAMMER_HIST })),
  (s) => s.weight === 20 && s.reps === 10,
  '20 x 10',
);
const INCL_1216 = logged0('2026-12-16', [[40, 8], [40, 7], [40, 7]]);
const INCL_HIST: LastSession[] = [INCL_1216, logged0('2026-12-11', [[40, 6], [40, 5]]), session('2026-12-03', 3, 35, 9)];
check(
  'incline 40 x 8/7/7 in 8 to 10, up from 6/5: hold 40, ask 8',
  suggest(INCL_1216, plan({ type: 'weighted', targetReps: 8, rangeWidth: 2, increment: 2.5, today: '2026-12-21', recent: INCL_HIST, history: INCL_HIST })),
  (s) => s.weight === 40 && s.reps === 8,
  '40 x 8',
);
const FLAT_1216 = logged0('2026-12-16', [[40, 7], [40, 7], [40, 7]]);
const FLAT_HIST: LastSession[] = [FLAT_1216, logged0('2026-12-11', [[40, 7], [40, 7], [40, 7]]), session('2026-12-03', 3, 35, 9)];
check(
  'one short twice at the same weight with no rep gained: the drop still comes',
  suggest(FLAT_1216, plan({ type: 'weighted', targetReps: 8, rangeWidth: 2, increment: 2.5, today: '2026-12-21', recent: FLAT_HIST, history: FLAT_HIST })),
  (s) => s.weight != null && s.weight < 40,
  'lighter than 40',
);
/* F7, 2026-12-21: 28 x 10/10/10 in 8 to 10 is 1.7% short of 30 x 8 by Epley, inside one rep. */
const INC_TOP = logged0('2026-12-18', [[28, 10], [28, 10], [28, 10]]);
const INC_TOP_HIST: LastSession[] = [INC_TOP, logged0('2026-12-04', [[28, 10], [28, 9], [28, 9]])];
check(
  'incline 28 x 10/10/10 in 8 to 10: take 30 now, not "once more" (within 3% is earned)',
  suggest(INC_TOP, plan({ type: 'weighted', targetReps: 8, rangeWidth: 2, ladder: [24, 26, 28, 30, 32], today: '2026-12-22', recent: INC_TOP_HIST, history: INC_TOP_HIST })),
  (s) => s.weight === 30 && s.reps === 8,
  '30 x 8',
);
{
  const ladderSrc = fs.readFileSync(new URL('../../../scripts/check-ladder.mjs', import.meta.url), 'utf8');
  const m = ladderSrc.match(/const RUNG_TOLERANCE = ([\d.]+);/);
  ran++;
  if (m != null && Number(m[1]) === RUNG_TOLERANCE) console.log('ok    check-ladder.mjs uses the engine\'s RUNG_TOLERANCE');
  else { failed++; console.log(`FAIL  check-ladder.mjs RUNG_TOLERANCE is ${m?.[1] ?? 'missing'}, the engine's is ${RUNG_TOLERANCE}`); }
}
const COLLAPSE = logged0('2026-12-16', [[20, 9], [20, 9], [20, 3]]);
/* The session before was worse (8/8/2), so a rep WAS gained: only the collapse rule drops it. */
const COLLAPSE_HIST: LastSession[] = [COLLAPSE, logged0('2026-12-04', [[20, 8], [20, 8], [20, 2]]), session('2026-11-24', 3, 18, 12)];
check(
  'a set that collapsed (9/9/3 on a 10 floor) drops even though the median is one short',
  suggest(COLLAPSE, plan({ type: 'weighted', targetReps: 10, rangeWidth: 4, ladder: [14, 16, 18, 20, 22], today: '2026-12-21', recent: COLLAPSE_HIST, history: COLLAPSE_HIST })),
  (s) => s.weight != null && s.weight < 20,
  'lighter than 20',
);
const PULL_1216 = logged0('2026-12-16', [[100, 5], [100, 5], [100, 4]]);
check(
  'a weight he typed at this gym is not rounded: 93 stays 93',
  suggest(PULL_1216, plan({ type: 'weighted', targetReps: 8, rangeWidth: 2, increment: 2.5, today: '2026-12-21', gymSince: '2026-11-18', history: [PULL_1216, session('2026-12-07', 3, 93, 8)] })),
  (s) => s.weight === 93,
  '93',
);
check(
  'the gap counts from a note-filled session too (lastSeen)',
  suggest(session('2026-11-20', 3, 16, 8), plan({ type: 'weighted', targetReps: 8, rangeWidth: 2, increment: 2, today: '2026-12-21', lastSeen: '2026-12-12' })),
  (s) => !/Back after/.test(s.reason),
  'no "Back after"',
);

/* ---- 2026-12-21 audit: a real miss with no history to fall back on, and a loaded hold after a gap ---- */
/* HIS LEG PRESS, 12-10: 170 x 5/5/5 on a 10 to 12 range. No session here ever made 10 for every set, so
   nothing was "proven" and the card held 170 and asked for 6. */
const LEGP_1210 = logged0('2026-12-10', [[170, 5], [170, 5], [170, 5]]);
const LEGP_HIST: LastSession[] = [LEGP_1210, logged0('2026-11-23', [[140, 8], [160, 6], [180, 5]]), logged0('2026-11-19', [[120, 8], [120, 6], [120, 6]])];
check(
  'leg press 170 x 5/5/5 in 10 to 12 with nothing proven: a weight he can do for 10, not 170 x 6',
  suggest(LEGP_1210, plan({ type: 'weighted', targetReps: 10, rangeWidth: 2, increment: 5, loadStep: 2.5, today: '2026-12-22', recent: LEGP_HIST, history: LEGP_HIST })),
  (s) => s.weight != null && s.weight >= 135 && s.weight <= 150 && s.reps === 10,
  '135 to 150 x 10 (170 x 5 is a max of about 198, which is 148 for 10)',
);
check(
  'one rep short with nothing proven still holds the weight (the overshoot side)',
  suggest(logged0('2026-12-16', [[55, 5], [55, 5]]), plan({ type: 'weighted', targetReps: 6, rangeWidth: 2, increment: 2.5, loadStep: 2.5, today: '2026-12-22', recent: [], history: [logged0('2026-12-16', [[55, 5], [55, 5]])] })),
  (s) => s.weight === 55 && s.reps === 6,
  '55 x 6',
);
check(
  'a ramp whose every set missed the range by two or more drops too (140x8 160x6 180x5 in 10 to 12)',
  suggest(LEGP_HIST[1]!, plan({ type: 'weighted', targetReps: 10, rangeWidth: 2, increment: 5, loadStep: 2.5, today: '2026-11-27', recent: LEGP_HIST.slice(1), history: LEGP_HIST.slice(1) })),
  (s) => s.weight != null && s.weight >= 125 && s.weight <= 160 && s.reps === 10,
  '125 to 160 x 10, never 180 x 6',
);
/* A weight done for every set months ago is not a target on a day he fell this far short of it (adversary,
   2026-12-21): 90 x 4 is a max of 102, so 85 x 12 was more than his best set that day could give. */
const FAR_SQUAT = logged0('2026-12-20', [[70, 8], [80, 6], [90, 4]]);
check(
  'far short with a heavier weight proven earlier: what today says he can do, not 85 x 12',
  suggest(FAR_SQUAT, plan({ type: 'weighted', targetReps: 10, rangeWidth: 2, increment: 5, loadStep: 2.5, today: '2026-12-22', recent: [FAR_SQUAT], history: [FAR_SQUAT, logged0('2026-12-02', [[85, 12], [85, 12], [85, 12]])] })),
  (s) => s.weight === 75 && s.reps === 10,
  '75 x 10',
);
check(
  'at the lightest dumbbell a real miss has nothing lighter: hold it, never go up',
  suggest(logged0('2026-12-16', [[4, 5], [4, 5], [4, 5]]), plan({ type: 'weighted', targetReps: 10, rangeWidth: 2, ladder: [4, 6, 8], loadStep: 2.5, today: '2026-12-22', recent: [], history: [] })),
  (s) => s.weight === 4,
  '4',
);
/* HIS FARMER CARRY: 20 kg x 40 s three times on 11-23, 29 days before. The card read "x 40s" with no
   weight, and the weight box asked for a number he had already given it. */
check(
  'farmer carry after a gap names its weight: about 10% under 20, 40 s',
  suggest(session('2026-11-23', 3, 20, 40), plan({ type: 'timed', targetReps: 40, ladder: [14, 16, 18, 20, 22, 24], loadStep: 2.5, today: '2026-12-22' })),
  (s) => s.weight === 18 && s.reps === 40 && /18/.test(s.reason),
  '18 kg x 40 s',
);
check(
  'an unloaded hold after a gap still aims at its best seconds, with no weight',
  suggest(session('2026-11-19', 2, null, 25), plan({ type: 'timed', targetReps: 20, rangeWidth: 15, today: '2026-12-22' })),
  (s) => s.weight === null && s.reps === 25,
  'no weight, 25 s',
);

console.log('-'.repeat(70));
console.log(`${ran} cases, ${failed} failed`);
process.exit(failed ? 1 : 0);

