/** Pure program helpers, no filesystem access, safe to import from client components too.
 *  Split out of program.ts (which is 'server-only' because it reads content/gym/*.json off disk)
 *  so GymClient.tsx can share the exact same plate-math/swap logic instead of reimplementing
 *  a second copy that could drift from what the server actually computed. */
import type { Day, DayKey, Exercise, Alt, ExerciseType } from './types';

/** THE TABS, in order. TWO FULL-BODY SESSIONS AGAIN since 2026-10-11 (keys 'fa', 'fb'), on his
 *  words: "now we are regressing into four different sessions, whereas before we made it into two
 *  different sessions that I can just repeat during the week ... if I miss one, then it's like, oh,
 *  do I go to the next one?" With two, the next one is always the other one. The four-session week
 *  (l1 u1 l2 u2, 2026-10-04 to 10-11) was an agent's call and was never trained. Session A and B
 *  (keys 'a', 'b') ran 2026-09-06 to 2026-10-04; keys a to d
 *  before 2026-09-03, weekday names before that. Old rows keep their keys and render by their stored
 *  title, so no key is ever reused for a different session. */
/*  FIVE SESSIONS SINCE 2026-11-18, Smart Fit Pizarro, weekday mornings: lower, upper, lower, upper,
 *  lower. New keys, so no old row is read as one of these. A missed morning does not skip a session:
 *  the next one is the one after the last one done, as before. */
export const DAY_ORDER: DayKey[] = ['lo1', 'up1', 'lo2', 'up2', 'lo3'];
/** THE ROTATION: the next lifting session is the one done longest ago, which in order is this list, but
 *  never the same half of the body two days running (`pickNextDay` in round.mts, 2026-12-18: lo3 wraps
 *  to lo1). It reads the half off the first two letters of the key. cycle.ts reads only this list. */
export const ROTATION: DayKey[] = ['lo1', 'up1', 'lo2', 'up2', 'lo3'];
/** The first day of the current rotation. Watch lifts before it are not steps of it: without this,
 *  a rotation with nothing logged under its keys yet counted every watch lift ever recorded. */
export const ROTATION_SINCE = '2026-11-19';
/** THE FREE DAY's key in gym_set and gym_session, since 2026-10-10. Not a programme day and not in
 *  ROTATION, so nothing logged under it moves the rotation: the next session waits for him. */
export const FREE_DAY = 'free';

/* The cycle is rolling: computeNextUp picks the next session from what was actually logged and from
 * what the watch saw. GymClient has derived a readable name from the day's own title since
 * 2026-08-11 ("Session A: squat, bench, row" -> "Session A") rather than carrying a second field
 * that could drift from what it labels. The hub row was still printing the raw key, so the front
 * door said "Next up monday" while the page it linked to said "Lower B". Same function now, both
 * places. */
export function splitName(d: { title: string; name: string }): string {
  const head = d.title.split(/:\s/)[0]?.trim();
  return head || d.name;
}
/* THE TIME BUDGET IS DELETED, 2026-08-22. BUDGETS, DEFAULT_BUDGET, exPriority, budgetKeep and
 * budgetedBlocks all lived here and all went together.
 *
 * They asked him to predict the length of a session before starting it, and he gets that wrong in
 * both directions. He also worked out what the cap was actually doing: "what you do between the
 * full and the 25 is just you're taking out everything that comes after the main lift. Why don't
 * you just have one and I'll check everything that I will do?"
 *
 * The block ORDER and `role` already carry that priority, so the page states the drop direction in
 * one sentence and shows the whole day. Deleted rather than left unused, because dead code that
 * still typechecks is how a "budget" reappears in a payload nobody meant to send.
 * Recoverable from git history: this file at ba3385c. */

export function exType(ex: Exercise | Alt): ExerciseType {
  return ex.timed ? 'timed' : ex.bodyweight ? 'bodyweight' : 'weighted';
}

export function parseTargetReps(reps: string | undefined): number | null {
  const m = String(reps ?? '').match(/\d+/);
  return m ? parseInt(m[0], 10) : null;
}

/* WHAT `parseTargetReps` THROWS AWAY, and the suggestion line has been printing the remainder as if
 * it were the whole thing.
 *
 * Nine logged slots carry a unit in `reps`: "8/leg", "8/side", "10/side", "4/side", "30s/side",
 * "20/side". The prescription line renders the string in full ("3x8/leg"), and four lines below it
 * the suggestion rendered `x ${suggestion.reps}`, which is "x 8". Two numbers for one quantity, one
 * of them half the other, on the same card.
 *
 * This is the farmer carry's fault a second time. That card said "40 reps" of something measured in
 * SECONDS, three contradictory answers were live for five days, and the lesson written down after it
 * was that a number without its unit is a different number. `parseTargetReps` strips the unit
 * because the engine does arithmetic on the count; the SCREEN needs it back.
 *
 * The whole remainder, not a recognised list of suffixes: "30s/side" has to come back as "s/side",
 * and a table of known units is a table that goes stale the first time somebody writes "8/arm". */
export function repSuffix(reps: string | undefined): string {
  const s = String(reps ?? '').trim();
  const m = s.match(/^\s*\d+/);
  return m ? s.slice(m[0].length) : '';
}

export function restSeconds(rest: string | undefined): number {
  const m = String(rest || '').match(/([\d.]+)\s*(min|s)/i);
  if (!m) return 60;
  return m[2]!.toLowerCase() === 'min' ? Math.round(parseFloat(m[1]!) * 60) : parseFloat(m[1]!);
}

/** Everything a set costs that is NOT prescribed rest: setup, plate changes, walking between zones,
 *  waiting for equipment, and the set itself. Fitted from his real logged sessions by
 *  HealthOS/server/fit-session-time.mjs, not guessed, and kept at the same value rather than
 *  re-derived here.
 *
 *  TWO THINGS TO KNOW BEFORE TRUSTING IT. It is 2.5 minutes PER SET, which is the dawdling
 *  quantified: the watch export shows 45 to 75% of every session below 110 bpm and a 28-minute hole
 *  inside Thursday 20 August. And the fit is stale, because fit-session-time.mjs reads gym.html and
 *  the local SQLite `sets` table, both retired: the table stopped being written on 2026-08-09 when
 *  the app moved to Neon. So this predicts how long a session HAS taken him, which is exactly what
 *  the page claims when it prints it, and it is not a claim about how long the work needs. */

/* THE SESSION-TIME MODEL IS GONE. Deleted 2026-08-27. `exMinutes`, `dayMinutes` and
 * `dayTimeBreakdown` were here; nothing has called any of them since the paragraph they fed was cut
 * from /gym earlier the same day.
 *
 * WHY IT IS DELETED RATHER THAN KEPT FOR LATER. It printed "the whole day is about 164 min" on a day
 * his watch says he does in 60 to 103 and his own note called "about 40 min". The reason is
 * structural, not a tuning error: every set was charged its prescribed rest PLUS a 2.5 minute
 * overhead constant, so the total could never fall below sets x (rest + 150s) no matter what he
 * actually did. The constant was fitted by fit-session-time.mjs against a local SQLite table that
 * stopped being written on 2026-08-09, so it cannot be re-fitted from anything live either.
 *
 * The honest replacement already exists and is better: /gym/log prints the minutes the WATCH
 * recorded for each session, next to the sets he logged. A measurement, per session, instead of one
 * model applied to a prescription.
 *
 * If a page ever wants a prescribed duration again, derive it from `restSeconds` and the real
 * distribution in health_watch_session rather than resurrecting this. git history has it. */

/* NO PLATE_IDS, 2026-09-27. A hand-typed list of barbell ids lived here and named `bench-press` and
 * `bb-ohp` while the week's ids are `bb-bench-press` and `bb-overhead-press`, so plate math never
 * showed on either. Which lifts are barbell lifts is in the catalogue (`implement`); `barbellIds` in
 * ladder.ts reads it on the server and the page passes the list in. */
/* THE BAR AND THE PLATES ARE THE GYM'S, since 2026-11-18. They were constants here (a 45 lb bar,
 * 45/35/25/10/5/2.5 plates) and the gym moved to Smart Fit Pizarro, where the plates say 20 and 10
 * and the bar is 20 kg. They are read from `barbell` in content/gym/equipment.json on the server
 * (`gear()` in ladder.ts) and passed in, so the page's bundle carries three numbers and not the file. */
export interface Gear { unit: 'kg' | 'lb'; bar: number; plates: number[] }

/** The smallest jump the plates make: a pair of the smallest plate. 2.5 kg, or 5 lb in Calgary. */
export const loadStep = (g: Gear): number => 2 * Math.min(...g.plates);

export function plateMath(w: number | string | null | undefined, g: Gear): string | null {
  const weight = typeof w === 'string' ? parseFloat(w) : w;
  const BAR = g.bar;
  if (weight == null || isNaN(weight) || weight < BAR) return null;
  let per = (weight - BAR) / 2;
  const out: number[] = [];
  for (const p of [...g.plates].sort((a, b) => b - a)) {
    while (per >= p - 0.01) {
      out.push(p);
      per -= p;
    }
  }
  return out.length ? `${out.join(' + ')} per side` : 'empty bar';
}

/** bar x10, 50% x5, 70% x3, and (a target past about four bars) 85% x1. For barbell main lifts
 *  loaded heavy enough (about two bars) that a ramp is worth the time. The thresholds were 95 and
 *  185 lb on a 45 lb bar, so they are kept as the same multiples of whatever bar the gym has.
 *  This function does not know the implement: the CALLER checks it is a barbell lift. */
export function warmupRamp(targetWeight: number | null, g: Gear): string | null {
  const BAR = g.bar;
  if (targetWeight == null || targetWeight < BAR * (95 / 45)) return null;
  const step = loadStep(g);
  const r = (w: number) => Math.max(BAR, Math.round(w / step) * step);
  let ramp = `bar×10 · ${r(targetWeight * 0.5)}×5 · ${r(targetWeight * 0.7)}×3`;
  if (targetWeight >= BAR * (185 / 45)) ramp += ` · ${r(targetWeight * 0.85)}×1`;
  return ramp;
}

// ---- swap resolution ----

/** The exercise as actually being performed today, given a swap map of { originalId: Alt }.
 *  Every field the alt does not carry comes from the slot. The alt's `timed` and `bodyweight` are
 *  filled in from the catalogue on the server (`variantType` in ladder.ts, applied in page.tsx), so
 *  a hold swapped in for a rep exercise does not inherit a reps box. */
export function effectiveExercise(ex: Exercise, swap: Alt | undefined): Exercise {
  return swap ? ({ ...ex, ...swap } as Exercise) : ex;
}

export function findExercise(day: Day, id: string): Exercise | null {
  for (const b of day.blocks) {
    for (const e of b.exercises) if (e.id === id) return e;
  }
  return null;
}
