/** Double-progression engine. Pure functions, no I/O.
 *
 * Direct port of HealthOS server/progression.mjs: the algorithm itself is unchanged, only the
 * language. See that file's own comments (kept below) for the reasoning; this is not a redesign.
 *
 * Rep range = [targetReps, targetReps + rangeWidth], default width 2.
 *   Hit top on all working sets  -> +increment, reset to bottom reps
 *   Anything below top           -> hold weight, build reps toward top
 *
 * No auto-deload from a single session in v1: a deload is a MULTI-session stall signal (see the
 * 3-session check below), and one bad day never triggers it.
 */

export type ExerciseType = 'weighted' | 'bodyweight' | 'timed';

export interface SetRecord {
  weight: number | null;
  reps: number | null;
}

export interface LastSession {
  date: string;
  sets: SetRecord[];
}

export interface PlanInput {
  targetReps?: number;
  type?: ExerciseType;
  increment?: number;
  /** Width of the rep range above targetReps. Default 2. See RANGE_WIDTH below for why some
   *  exercises need a wider one. */
  rangeWidth?: number;
  today?: string;
  recent?: LastSession[] | null;
  /** A LONGER WINDOW than `recent`, newest first, `last` included (the plan route sends eight
   *  sessions). Read only by `provenTarget` below, to find a weight he has already done for every
   *  working set. Kept apart from `recent` so the stall detector keeps its three-session window. */
  history?: LastSession[] | null;
  /** True when the logged number is COUNTERWEIGHT rather than load, so progress means it goes DOWN.
   *
   *  The assisted pull-up is the case: less assistance is harder. Its cue has always said so, in the
   *  words he reads at the machine, while the engine added an increment and made the next set easier.
   *  This is a fact about the machine, not a judgement about his training. */
  assistance?: boolean;
  /** THE WEIGHTS THAT EXIST for this lift, ascending, when the implement has a fixed set of them.
   *
   *  Supplied for dumbbell lifts, out of `portable.dumbbells.ladder` in equipment.json. His rack
   *  steps by 2.5 lb up to 20 and by 5 lb after, which one `increment` plus a round-to-nearest-5
   *  cannot express: from 12.5 the old arithmetic returned 20, skipping two dumbbells that are on
   *  the rack. When this is present the engine reads the next entry instead of computing one.
   *
   *  Absent for the barbell (plates make any multiple of 5 reachable, and `PLATES` in
   *  program-shared.ts already tells him which to load) and for the cable stacks, whose 2.5 lb pin
   *  positions a single `increment` describes; the plan route derives that 2.5 from the implement
   *  (`incrementFor` in ladder.ts), because no slot in program.json sets one. */
  ladder?: number[] | null;
  /** The smallest jump the barbell plates make in the gym's unit (2.5 kg at Pizarro, 5 lb in Calgary).
   *  Rounding and the default increment use it. Default 5, which is what every test was written in. */
  loadStep?: number;
  /** The day he started at this gym (equipment.json `since`): a weight logged on or after it exists. */
  gymSince?: string;
  /** The newest date he did this lift by any row, note-filled included. The gap is counted from it
   *  when it is newer than `last` (a noted session at his typed weight is not in the history). */
  lastSeen?: string;
  /** The gym's unit, for the sentences on the card. 'lb' when absent (every test was written in it). */
  unit?: string;
  /** The rep count is a CEILING SET BY A PERSON and the engine may not move it, in either
   *  direction. True for the two plyometric primers.
   *
   *  His words, 2026-08-28: "I NEVER KNEW 3 REPS WAS A THING I JUST THOUGHT I SHOULD DO AS MANY AS
   *  I CAN." The box jump card said 3 x 3 and he logged 10 reps a set for three sessions. The card
   *  was right and nobody had told him why, so he read the number as a floor. The engine then read
   *  his log and agreed with him: `progression: "reps"` means "add a rep where you can", so once
   *  the log said 10 the card asked for 10, and the app and its own cue gave opposite instructions
   *  on one screen with every gate green.
   *
   *  What a jump progresses on is SETS, which is contact count, which is what the evidence says
   *  (Deng 2024, section 4 of HealthOS/knowledge/training-programme-evidence.md: "Progress by
   *  quality and contact count, not height or distance"). The fourth jump of a set is slower than
   *  the first and a slow jump is a different exercise. That is a decision about dose, so it is
   *  made in program.json by changing `sets`, not by an engine reading a log. */
  fixedReps?: boolean;
  /** Whatever `reps` in program.json carries after its leading number: "/side", "/leg", "s/side".
   *  Only used to build a sentence he reads; the arithmetic is on the count alone. */
  repSuffix?: string;
  /** The weight to put on the card the FIRST time a lift is logged, and the sentence that says so,
   *  from the slot's `firstWeight` in program.json (derived in ladder.ts, never sent by the client).
   *  Added 2026-10-04 for the Smith hip thrust: "First time: log your working weight" left the one
   *  number he needed under a collapsed "How to do it". */
  firstWeight?: { weight: number; say: string } | null;
}

export interface Suggestion {
  weight: number | null;
  reps: number;
  reason: string;
}

/* THE LADDER HAS TO CLOSE. Default 2, overridable per exercise, and the reason is arithmetic.
 *
 * Double progression says: hold the weight until you hit the TOP of the range on every working
 * set, then add one increment and drop back to the BOTTOM. That only works if the strength banked
 * climbing bottom to top is at least what the next load step demands. Using Epley (e1RM = w *
 * (1 + reps/30)):
 *
 *   banked   = w * (1 + top/30)
 *   demanded = (w + increment) * (1 + bottom/30)
 *
 * If banked < demanded, completing the range STILL does not earn the jump. You take it, fail it,
 * fall back, and oscillate forever.
 *
 * Measured 2026-08-22 across the whole programme: eight of fifteen logged lifts were in that state,
 * and every one of them was a dumbbell or cable movement where 5 lb is a large fraction of the
 * load. The overhead press is the proof: 60x10x10x10, then 65x8x8x8, then back to 60, then 65
 * again, then back to 60. Six sessions in three months and an estimated max of 80, 82, 80, 82, 80,
 * 76. At 65 lb, three sets of ten banks 86.7 and the jump to 70 demands 88.7, so even doing
 * everything the app asked, the next rung was out of reach. Meanwhile every barbell lift, where
 * 5 lb is 3% rather than 8%, climbed: squat 135x10 to 185x6, RDL 165x8 to 225x4.
 *
 * content/gym/validate.mjs computes this for every logged exercise and fails the build on a gap. */
const RANGE_WIDTH = 2;
const FIRST_TIME = 'First time: log your working weight.';
/** Timed holds step by five seconds, not by one: a one-second step is inside the error of counting
 *  it, and "add a rep" is the wrong word for a hold. */
const TIMED_STEP = 5;
const GAP_DAYS = 21;

const r1 = (n: number) => Math.round(n * 10) / 10;

/** Round a barbell/dumbbell load to something loadable (nearest 5 lb), but keep sub-5 increments
 *  (cable stacks etc.) intact when increment < 5. */
/* THE PLATE STEP OF THE GYM, set at the top of each `suggest` call from `plan.loadStep`. It was a
 * literal 5 (lb) until 2026-11-18, when the gym became Smart Fit Pizarro and the plates kg: a 2.5 kg
 * jump is a pair of 1.25s. `suggest` is synchronous and sets this before any helper reads it. */
let LOAD_STEP = 5;
function roundLoad(w: number, increment: number): number {
  if (increment && increment < LOAD_STEP) return r1(w);
  return r1(Math.round(w / LOAD_STEP) * LOAD_STEP);
}

/* A RACK IS A LIST OF WEIGHTS THAT EXIST, NOT A STEP SIZE, and the engine had no way to say so.
 *
 * Every weighted lift carried one `increment`, and `roundLoad` then snapped the result to the
 * nearest 5 lb. His rack steps by 2.5 up to 20 and by 5 after it, so from 12.5 lb the old
 * arithmetic returned 20: it skipped 15 and 17.5, both of which are on the rack, and asked for a
 * 60% jump. No single increment is right at both ends, so the fix is not a better number.
 *
 * `ladder` is the rack itself, out of `equipment.json`. When one is supplied the engine asks it for
 * the next entry rather than doing arithmetic, and it does not know or care what the step is.
 *
 * The FLOOR clause matters as much as the ceiling. Off the top of the ladder the answer is the top,
 * not a weight that does not exist: 90 lb is the heaviest dumbbell in the building and a card asking
 * for 95 sends him looking for it. Off the bottom it returns the lowest rung, because he has to hold
 * something. Both directions are in the tests. */
function stepUp(w: number, increment: number, ladder?: number[] | null): number {
  if (!ladder || !ladder.length) return roundLoad(w + increment, increment);
  const next = ladder.find((x) => x > w);
  return next ?? ladder[ladder.length - 1]!;
}

function stepDown(w: number, increment: number, ladder?: number[] | null): number {
  if (!ladder || !ladder.length) return roundLoad(w - increment, increment);
  const below = ladder.filter((x) => x < w);
  return below.length ? below[below.length - 1]! : ladder[0]!;
}

/** The rung at or below a target. Used by the deload, which aims at ~90% of a stalled weight: the
 *  nearest rack weight NOT ABOVE that target, because a deload that rounds upward is not a deload. */
function stepTo(target: number, increment: number, ladder?: number[] | null): number {
  if (!ladder || !ladder.length) return roundLoad(target, increment);
  const at = ladder.filter((x) => x <= target);
  return at.length ? at[at.length - 1]! : ladder[0]!;
}

/** The weight actually worked at: the most-used weight across working sets. Drops a heavy top
 *  single (e.g. 185x3) in favour of the real work weight (145x8x8). Tie-break: the HEAVIER weight,
 *  since 2026-09-27. It was the lighter one, so a logged warm-up set (95x5 then 135x8) made 95 the
 *  working weight and the card suggested a load he had only ramped through. A tie between two work
 *  weights is a session that climbed, and the heavier one is where it ended. `getLoggedHistory` in
 *  db.ts breaks its `mode()` tie the same way. */
export function workingWeight(sets: SetRecord[], bottom?: number): number | null {
  const counts = new Map<number, number>();
  for (const s of sets) {
    if (s.weight == null) continue;
    counts.set(s.weight, (counts.get(s.weight) || 0) + 1);
  }
  if (counts.size === 0) return null;
  /* EVERY WEIGHT ONCE, since 2026-10-04: a ramp, not a working weight. His bench on 2026-10-03 was
   * 135x12, 155x9, 175x5, three weights one set each, and the heavier tie-break below made 175 the
   * working weight, so the card asked for 175 x 6 off one set of 5: his estimated max, three times.
   * When no weight was repeated, the working weight is the heaviest one he took into the rep range
   * (155 for 9 here). Only when nothing reached the range does the heaviest stand. A weight done for
   * two or more sets still beats any single set, which the mode below already guarantees. */
  if (bottom != null && Math.max(...counts.values()) === 1) {
    const inRange = sets.filter((s) => s.weight != null && (s.reps ?? 0) >= bottom).map((s) => s.weight as number);
    if (inRange.length) {
      const top = Math.max(...inRange);
      /* TWO OR MORE HEAVIER SETS ONE REP SHORT of the range are a climb, not a warm-up (his RDL 11-23:
         60x10, 70x7, 75x7 read as "hit 10 at 60: up to 62.5"). Only within 25% of the in-range weight:
         20x15, 40x5, 60x5 is a warm-up ramp to one heavy pair, never "60 x 6" (2026-12-03 adversary). */
      const near = sets.filter((s) => s.weight != null && (s.weight as number) > top && (s.weight as number) <= top * 1.25 && (s.reps ?? 0) === bottom - 1).map((s) => s.weight as number);
      return near.length >= 2 ? Math.max(...near) : top;
    }
  }
  let best: number | null = null;
  let bestN = -1;
  for (const [w, n] of counts) {
    if (n > bestN || (n === bestN && best !== null && w > best)) {
      best = w;
      bestN = n;
    }
  }
  return best;
}

/* THE RUNG THAT THE RANGE CANNOT EARN, and the two gates in this repo disagreed about it for a week.
 *
 * `banked` is the estimated max at the TOP of the prescribed range; `demanded` is the estimated max
 * the NEXT rung asks for at the BOTTOM of it. Where banked >= demanded the ladder closes and double
 * progression works: finish the range, take the step, keep it. Where it does not, finishing the
 * range still does not earn the jump, so he takes it, fails it, falls back, and oscillates. The
 * overhead press did that all year at 60 to 65 lb.
 *
 * ONE LIFT WAS LIVE IN THAT STATE, and this is what it cost. `a/db-lateral-raise` at 20 lb: a
 * window of 12 to 20 banks 33.3 and the next dumbbell, 25 lb, demands 35.0, a margin of -1.7.
 * `scripts/check-ladder.mjs` exited 1 on it for six of the seven days to 2026-09-04, writing its
 * warning into a log file nobody opens. Its suggested fix was `"rangeWidth": 11`, and
 * `content/gym/validate.mjs` REFUSES 11 with a sourced reason: a 12 to 23 window is past Iversen's
 * 15 RM ceiling, and the same message says what coaches do instead, which is
 * "two top-range sets before moving up, or a cable, not with eleven more reps".
 *
 * So one tool named a fix the other tool forbids, each was individually right, and the lift stayed
 * broken in the gap between them. That is the shape of complaint he made on 2026-09-04: "we fix
 * something, something else changes, something outbreaks".
 *
 * THE FIX IS THE ONE validate.mjs ALREADY NAMES, and it lives here rather than in the data because
 * it is arithmetic and it generalises: any lift whose next rung is not earned by its own range holds
 * at the top for a SECOND session before taking it. That is a real strength signal rather than a
 * wider rep window, it needs no per-exercise number to be maintained, and it costs nothing on the
 * lifts whose ladder already closes, which is every barbell lift on the page.
 *
 * Epley throughout, the same formula validate.mjs and check-ladder.mjs both use, so the three
 * cannot drift. */
/* WITHIN 3% COUNTS AS EARNED (2026-12-21, engine audit F7). One rep is about 3.3% of an Epley
   estimate, so a test finer than that holds him a week on noise: his incline 28 x 10/10/10 banks 37.3
   against 38.0 for 30 x 8 (1.7% short), the lat pulldown 124.0 against 124.1. Gaps of 4% and more (OHP
   50 to 55, machine chest press, high row, the pec deck) still hold a second session. Mirrored in
   scripts/check-ladder.mjs; progression.test.ts fails if the two differ. */
export const RUNG_TOLERANCE = 0.97;
function rungIsEarned(ww: number, next: number, bottom: number, top: number): boolean {
  if (next <= ww) return true;
  const banked = ww * (1 + top / 30);
  const demanded = next * (1 + bottom / 30);
  return banked >= demanded * RUNG_TOLERANCE;
}

/** Did the session BEFORE the last one also finish at the top of the range, at the same weight?
 *  `recent[0]` is the same session as `last`, so the second entry is the one that answers this. */
function toppedPreviousSession(recent: LastSession[] | null | undefined, ww: number, top: number, bottom: number): boolean {
  const prev = recent?.[1];
  if (!prev) return false;
  const ss = (prev.sets || []).filter((x) => (x.reps ?? 0) > 0);
  if (!ss.length) return false;
  if (workingWeight(ss, bottom) !== ww) return false;
  const reps = ss.filter((x) => x.weight === ww).map((x) => x.reps ?? 0);
  return reps.length > 0 && Math.min(...reps) >= top;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2026-08-25" -> "Aug 25", read off the string itself so no time zone can move the day. */
function shortDate(d: string): string {
  const m = /^\d{4}-(\d{2})-(\d{2})/.exec(d);
  return m ? `${MONTHS[Number(m[1]) - 1]} ${Number(m[2])}` : d;
}

/* A WEIGHT HE HAS ALREADY DONE FOR EVERY WORKING SET, since 2026-10-04 (coach review).
 *
 * When the last session fell short (two or more working sets under the bottom of the range, or a ramp
 * whose top set overshot it), holding the weight and asking for one more rep asks for a set he has
 * not shown he can do three times. His row on 2026-10-03 was 175 x 6/6/5 in an 8 to 10 range; on
 * 2026-08-25 he did 170 x 8/8/8. The second is a target, the first is a hope.
 *
 * Reads the history window (newest first) for the heaviest weight, not above the current one, at
 * which at least `needed` sets reached the bottom of the range. A set at a heavier weight counts for
 * a lighter one. For a counterweight lift every direction flips: less assistance is harder, so it
 * looks for the LEAST assistance not below the current one. The reps are the `needed`-th best he did
 * there on the most recent such date, capped at the top of the range. Null when nothing qualifies. */
function provenTarget(
  history: LastSession[] | null | undefined,
  ww: number,
  bottom: number,
  top: number,
  needed: number,
  assisted: boolean,
  increment: number = LOAD_STEP,
  ladder?: number[] | null,
  gymSince?: string,
): { weight: number; reps: number; date: string } | null {
  let best: { weight: number; reps: number; date: string } | null = null;
  for (const sess of history ?? []) {
    const ss = (sess.sets || []).filter((s) => (s.reps ?? 0) > 0 && s.weight != null && s.weight > 0);
    for (const w of new Set(ss.map((s) => s.weight as number))) {
      if (assisted ? w < ww : w > ww) continue;
      const reps = ss
        .filter((s) => (assisted ? (s.weight as number) <= w : (s.weight as number) >= w) && (s.reps ?? 0) >= bottom)
        .map((s) => s.reps ?? 0)
        .sort((a, b) => b - a);
      if (reps.length < needed) continue;
      /* A WEIGHT THAT EXISTS, since 2026-12-04. History from the old gym was typed in lb, so its sets
         read 70.3, 18.1, 27.2 kg, and the card asked for a barbell row of 70.3 and an 18.1 kg dumbbell
         (his 12-04 Upper 2). Rounded DOWN to the rack or the step: lighter than a weight he did for
         every set is still done. Same rounded weight on two dates: the newer stands, so his 70 of
         11-24 at this gym is named over the 70.3 of September. Not for a counterweight lift. */
      /* A weight he typed at THIS gym exists (he lifted it): 93 on the pulldown stack is not 92.5
         (2026-12-20 audit). Only older history, typed in lb elsewhere, is rounded. */
      const load = assisted || (gymSince && sess.date >= gymSince) ? w : floorLoad(w, increment, ladder);
      /* A rack whose lightest rung is above the old weight has nothing at or below it, and the rung
         lookup returns the lightest one: heavier than he did, called "done" (2026-12-05 adversary). */
      if (!(load > 0) || (!assisted && load > w)) continue;
      const cand = { weight: load, reps: Math.min(top, reps[needed - 1]!), date: sess.date };
      /* Same weight on two dates: the NEWER one stands (history is newest first), so the card names
         the most recent time he did it. */
      const better = !best || (assisted ? cand.weight < best.weight : cand.weight > best.weight);
      if (better) best = cand;
    }
  }
  return best;
}

/** THE EASY-RETURN START, his ruling 2026-11-18: about 10% under the old working weight, rounded DOWN
 *  to a weight that exists, and always at least one step under it so a converted or odd number (185 lb
 *  read as 83.9 kg) never rounds back up to where he was. */
/** "12%", the real drop, so the sentence never says 10% where the rack forced 33%. */
const under = (start: number, from: number): string => `${Math.round((1 - start / from) * 100)}%`;
/* A reference weight in a sentence. Off the half-kilo it is old-gym lb history (27.2 = 60 lb), which
   no rack here holds, so it reads "about 27" (2026-12-06 card read). */
const ref = (w: number): string => (Number.isInteger(w * 2) ? `${w}` : `about ${Math.round(w)}`);

function easyReturn(w: number, increment: number, ladder?: number[] | null): number {
  const target = floorLoad(w * 0.9, increment, ladder);
  const oneDown = ladder && ladder.length ? stepDown(w, increment, ladder) : floorLoad(w - increment, increment, ladder);
  return Math.max(0, Math.min(target, oneDown));
}

/** Round DOWN to a weight that exists: the rack rung at or below, or a whole number of increments. */
function floorLoad(target: number, increment: number, ladder?: number[] | null): number {
  if (ladder && ladder.length) return stepTo(target, increment, ladder);
  const inc = increment > 0 ? increment : LOAD_STEP;
  return r1(Math.floor(target / inc + 1e-9) * inc);
}

export function suggest(last: LastSession | null, plan: PlanInput = {}): Suggestion {
  const type = plan.type || 'weighted';
  const bottom = Number(plan.targetReps) || (type === 'bodyweight' ? 8 : 6);
  const top = bottom + (plan.rangeWidth != null ? Number(plan.rangeWidth) : RANGE_WIDTH);
  LOAD_STEP = plan.loadStep != null && plan.loadStep > 0 ? Number(plan.loadStep) : 5;
  const increment = plan.increment != null ? Number(plan.increment) : LOAD_STEP;
  /* Sorted and de-duplicated here rather than trusted from the caller: every function above reads
   * it positionally (`find` for the first entry above, `filter().at(-1)` for the last below), so an
   * unsorted array returns a silently wrong weight rather than throwing. `validate.mjs` gates the
   * stored file; this guards the seam. */
  const ladder = Array.isArray(plan.ladder) && plan.ladder.length
    ? [...new Set(plan.ladder.filter((n) => Number.isFinite(n) && n > 0))].sort((a, b) => a - b)
    : null;

  const sets = last && Array.isArray(last.sets) ? last.sets.filter((s) => (s.reps ?? 0) > 0) : [];

  /* A FIXED REP COUNT IS ANSWERED BEFORE ANYTHING ELSE IS CONSIDERED, including the long-gap probe
   * below and the "never suggest fewer than he already did" floor further down. Both of those exist
   * to stop the card going BACKWARDS against his log, and on a plyometric that protection is the
   * bug: his log says 10 and the prescription says 3, and 3 is the correct answer. See `fixedReps`.
   *
   * It says the number and the reason in the same breath, because "3" on its own is what he already
   * read as a floor. */
  if (plan.fixedReps) {
    /* "4 a set" WAS WRONG ON THE LATERAL BOUND and the screenshot is what caught it: the
     * prescription is 4/SIDE, `parseTargetReps` drops the unit for the arithmetic, and the sentence
     * built from the bare count said half the work. Same fault as the farmer carry's "40 reps" of
     * something measured in seconds. The unit travels with the number. */
    const unit = plan.repSuffix ? `${bottom}${plan.repSuffix}` : `${bottom} a set`;
    return {
      weight: null,
      reps: bottom,
      /* The unit and nothing else, on the four-kinds rule in AGENTS.md. Why a jump is three reps is
       * in the comment above and in the block `why`, not on the card. */
      reason: `${unit}.`,
    };
  }

  if (sets.length === 0) {
    if (plan.firstWeight && type === 'weighted') {
      return { weight: plan.firstWeight.weight, reps: bottom, reason: plan.firstWeight.say };
    }
    /* A hold or a bodyweight lift has no weight to log, so "log your working weight" was the wrong
       instruction on the side plank and the pull-up, both new on 2026-10-04. */
    if (type === 'timed') return { weight: null, reps: bottom, reason: 'First try: hold what you can, up to the time shown, and type the seconds.' };
    if (type === 'bodyweight') return { weight: null, reps: bottom, reason: 'First try: do what you can, up to the reps shown, and type the reps.' };
    return { weight: null, reps: bottom, reason: FIRST_TIME };
  }

  /* A WEIGHTED LIFT LOGGED WITHOUT A WEIGHT IS A FIRST TIME for the arithmetic, since 2026-09-27.
   * Reps typed with the weight box empty (or 0) reached the branches below as a working weight of
   * null, and the card printed "Got 8/8/8 at null: hold" or, after a gap, "Start at 0". There is no
   * load to build on, so the card asks for the one number it needs. */
  if (type === 'weighted') {
    const w0 = workingWeight(sets, bottom);
    if (w0 == null || w0 === 0) return { weight: null, reps: bottom, reason: FIRST_TIME };
  }

  // Long logging gap: probe one step above the old baseline instead of assuming continuity.
  if (plan.today && last?.date) {
    const from = plan.lastSeen && plan.lastSeen > last.date ? plan.lastSeen : last.date;
    const gap = Math.round((Date.parse(plan.today) - Date.parse(from)) / 86400000);
    if (gap > GAP_DAYS) {
      /* AN EASY RETURN, NOT A PROBE, since 2026-11-18. His ruling that day, five weeks off and a new
       * gym: "Easy return, 2 weeks". A hold or a bodyweight lift aims at his old best, no more. A
       * weighted lift starts about 10% under where he was (below), and the normal progression takes
       * it back up from the first session he logs, which is the two weeks. */
      if (type === 'timed') {
        /* A LOADED HOLD COMES BACK LIKE A WEIGHTED LIFT, since 2026-12-21: a little lighter, for the
           seconds on the card. It returned no weight at all, so his farmer carry read "x 40s" and the box
           asked for a weight he had logged a month earlier. */
        const held = workingWeight(sets);
        if (held != null && held > 0) {
          const start = easyReturn(held, increment, ladder);
          if (start > 0 && start < held) {
            return { weight: start, reps: bottom, reason: `Back after ${gap} days: start at ${start} for ${bottom} s, ${under(start, held)} under ${ref(held)}, where you were. Adjust live.` };
          }
          return { weight: held, reps: bottom, reason: `Back after ${gap} days: ${ref(held)} for ${bottom} s, where you were. Adjust live.` };
        }
        const best = Math.max(...sets.map((s) => s.reps ?? 0));
        return { weight: null, reps: best, reason: `Back after ${gap} days: aim for your last best, ${best} s.` };
      }
      if (type === 'bodyweight') {
        const best = Math.max(...sets.map((s) => s.reps ?? 0));
        return { weight: null, reps: Math.min(best, top), reason: `Back after ${gap} days: aim for your last best, ${Math.min(best, top)}.` };
      }
      const ww = workingWeight(sets, bottom) ?? 0;
      if (plan.assistance) {
        /* A counterweight: easier is MORE assistance. About 10% more, rounded to a step that exists. */
        const start = r1(Math.ceil((ww * 1.1) / LOAD_STEP - 1e-9) * LOAD_STEP);
        return { weight: start, reps: bottom, reason: `Back after ${gap} days: start with ${start} of help (you were at ${ref(ww)}), adjust live.` };
      }
      /* NO UPWARD PROBE FROM A WEIGHT HE COULD NOT HIT THE RANGE AT. Added 2026-09-06, found on his
       * real bench: last logged 2026-08-04 as 185x3, 185x3, 165x8 against a range of 6 to 10. The
       * working weight is 185 (two sets), so this branch printed "probe: 185 up one step to 190" on
       * a lift he had not touched in 33 days, for six reps, above a weight he managed for three. For
       * a beginner training alone under a bar, that card is the one that hurts him.
       *
       * The probe goes up only if he was inside the range at the working weight. Otherwise the card
       * offers the heaviest weight he DID hit the range at (165 here), and if there is none, the
       * working weight itself. The gap is still named, and "adjust live" still stands. */
      const repsAtWw = sets.filter((s) => s.weight === ww).map((s) => s.reps ?? 0);
      const madeRangeAtWw = repsAtWw.length > 0 && Math.min(...repsAtWw) >= bottom;
      if (!madeRangeAtWw) {
        const inRange = sets.filter((s) => (s.reps ?? 0) >= bottom && s.weight != null).map((s) => s.weight as number);
        const hold = inRange.length ? Math.max(...inRange) : ww;
        const start = easyReturn(hold, increment, ladder);
        return {
          weight: start,
          reps: bottom,
          /* "where you last made 8+" only when he did (2026-12-20 audit: the step-up never reached the
             range and the card still said so). */
          reason: inRange.length
            ? `Back after ${gap} days: start at ${start}, ${under(start, hold)} under ${ref(hold)}, where you last made ${bottom}+. Adjust live.`
            : `Back after ${gap} days: start at ${start}, ${under(start, hold)} under ${ref(hold)}, where you were. Adjust live.`,
        };
      }
      /* NO UPWARD PROBE AT ALL, since 2026-10-04. After a gap he starts where he was. His ruling,
       * 2026-09-01: "I'm more worried on like keeping my form and maybe improving on that than going
       * heavier." The standing dumbbell press is the case that found it: 32 days since its last
       * standing set at 60, the card offered 65, while his last press of any kind (seated, 2026-09-28)
       * was 60 for 6 and 7. This engine cannot see another id's sets, so it may not climb past this one. */
      const start = easyReturn(ww, increment, ladder);
      return { weight: start, reps: bottom, reason: `Back after ${gap} days: start at ${start}, ${under(start, ww)} under ${ref(ww)}, where you were. Adjust live.` };
    }
  }

  // ---- bodyweight / timed: progress on reps (or seconds), then add load ----
  if (type === 'bodyweight' || type === 'timed') {
    const repsList = sets.map((s) => s.reps ?? 0);
    const minReps = Math.min(...repsList);
    const timed = type === 'timed';
    const u = timed ? ' s' : '';
    /* A LOADED HOLD IS DOUBLE PROGRESSION TOO, since 2026-10-04. The farmer carry card read "x 125s"
     * against a prescription of 40 s at a heavier dumbbell, because this branch never looked at the
     * weight: past the top it held the seconds and left the load to him. When the sets carry a weight,
     * the top of the range earns the next dumbbell and the clock goes back to the bottom, exactly as a
     * weighted lift does. The card shows the load either way. A hold with no weight is unchanged. */
    const load = timed ? workingWeight(sets) : null;
    if (timed && load != null && load > 0 && minReps >= top) {
      const next = stepUp(load, increment, ladder);
      if (next > load) {
        return { weight: next, reps: bottom, reason: `Held ${repsList.join('/')} s at ${load}: up to ${next}, back to ${bottom} s.` };
      }
    }
    if (minReps >= top) {
      /* NEVER SUGGEST FEWER THAN HE ALREADY DID. This read `reps: top`, so once he passed the top of
       * the range the card asked him to go BACKWARDS, and the app wrote the number into his log:
       *
       *   box-jump      2026-08-27   reps 10    suggested_reps 5     (three sets, three sessions)
       *   farmer-carry  2026-08-25   reps 130   suggested_reps 40
       *   pushup        2026-08-25   reps 20    suggested_reps 8
       *
       * `top` is the ceiling of a prescribed RANGE, not a target, and for a bodyweight or timed
       * movement he can exceed it without anything being wrong. Found by 10-gym P1-3.
       *
       * This is the arithmetic half only. WHAT a box jump should actually progress on is his open
       * question in program.json, parked and due 2026-09-10, and it is not answered here: intent and
       * ground contact time are not things a card can measure. Holding is the honest instruction
       * until he rules. */
      return {
        weight: null,
        reps: Math.max(top, minReps),
        reason: `Hit ${repsList.join('/')}${u}, past the top of the range: hold here, or add load and drop back to ${bottom}${u}.`,
      };
    }
    /* WORDED PER TYPE, since 2026-09-27. A hold was told to "add a rep", and stepped by one second. */
    if (timed) {
      return {
        weight: load != null && load > 0 ? load : null,
        reps: Math.min(minReps + TIMED_STEP, top),
        reason: `Got ${repsList.join('/')} s: add ${TIMED_STEP} s where you can.`,
      };
    }
    return { weight: null, reps: Math.min(minReps + 1, top), reason: `Got ${repsList.join('/')}: add a rep where you can.` };
  }

  // ---- weighted: double progression on the working weight ----
  /* Never null here: the no-weight case returned FIRST_TIME above. */
  const ww = workingWeight(sets, bottom) as number;
  const assisted = plan.assistance === true;
  const workSets = sets.filter((s) => s.weight === ww);
  const repsAtWork = workSets.map((s) => s.reps ?? 0);
  const minReps = Math.min(...repsAtWork);
  const wd = repsAtWork.join('/');

  // Stall detection: 3 straight sessions at the same working weight with no rep progress, still
  // below the top of the range -> deload ~10% and rebuild. A multi-session signal, not a bad day.
  /* A DATE IS NOT A SESSION. `getRecentSessions` groups by date and takes whatever that date holds,
   * so a day with ONE logged set counted the same as a day with three, and the deload fired on the
   * strength of two single-set days:
   *
   *   2026-08-27   115x8  115x8  115x8     (three sets, against a prescription of two)
   *   2026-08-23   115x8                   (one set)
   *   2026-08-18   115x8                   (one set)
   *
   * The card then read "deload to 105" two days after he did MORE work than the day asked for. This
   * file's own header says a deload is a multi-session stall signal and that one bad day never
   * triggers it; a partial log is not a bad day, it is a missing one, and `/gym/log` exists because
   * his sessions are systematically under-logged: 31 lifting sessions in June and July have no app
   * rows at all. A detector that reads a partial log as a full session is guaranteed to misfire on
   * this user specifically. Found by 10-gym P1-4.
   *
   * Two sets is the floor, and it is deliberately not "half the prescription": that would need a
   * programme lookup in a pure function, and one logged set is the shape that carries no information
   * about whether he stalled, whatever the prescription was. */
  const MIN_SETS_FOR_A_SESSION = 2;
  const recAll = Array.isArray(plan.recent) ? plan.recent : null;
  const rec = recAll
    ? recAll.filter((sess) => (sess.sets || []).filter((s) => (s.reps ?? 0) > 0).length >= MIN_SETS_FOR_A_SESSION)
    : null;
  /* TWO EXEMPTIONS, both 2026-09-27.
   *
   * An ASSISTED lift never deloads here. The deload takes ten percent off the number, and on a
   * counterweight machine less of the number is a HARDER set, so a stall answered "deload to 35"
   * made the next session heavier, the opposite of what a deload is for.
   *
   * And a stall read off OLDER sessions does not outrank a heavier recent one. `rec` drops a session
   * with one logged set, so 125x8 on Thursday vanished from the window and three older sessions at
   * 115 read as a stall: the card said "deload to 105" the week he moved up. When the latest
   * session's working weight is above the stalled weight, he is not stalled. */
  if (rec && rec.length >= 3 && !assisted) {
    const last3 = rec.slice(0, 3).map((sess) => {
      const ss = (sess.sets || []).filter((s) => (s.reps ?? 0) > 0);
      const w = workingWeight(ss, bottom);
      const reps = ss.filter((s) => s.weight === w).map((s) => s.reps ?? 0);
      return { w, min: reps.length ? Math.min(...reps) : null, sets: ss.length, reps: [...reps].sort((a, b) => b - a) };
    });
    /* Like with like: his sessions log 2 or 3 sets, so the totals compare the best k sets of each, k the
       fewest any of the three has. A raw total read 10/9 after 9/9/9 as less work (adversary,
       2026-12-05), and an older 9/9 hid a stall behind two 9/9/9s. */
    const k = Math.min(...last3.map((x) => x.reps.length));
    const tot = last3.map((x) => x.reps.slice(0, k).reduce((a, b) => a + b, 0));
    const sameW = last3.every((x) => x.w != null && x.w === last3[0]!.w);
    /* NO PROGRESS MEANS NO REP GAINED ANYWHERE, since 2026-12-04. The weakest set alone read his
       incline at 28 as stalled after 9/9/9, 9/9/9, then 10/9/9: a rep more, and the card said
       "deload to 24". The total at the working weight must not have risen either. */
    const noProgress =
      last3[0]!.min != null && last3[1]!.min != null && last3[2]!.min != null
      && last3[0]!.min! <= last3[1]!.min! && last3[1]!.min! <= last3[2]!.min!
      && tot[0]! <= tot[1]! && tot[1]! <= tot[2]!;
    const movedUpSince = last3[0]!.w != null && ww > last3[0]!.w;
    /* A DELOAD IS LIGHTER OR IT IS NOT GIVEN, since 2026-12-04. With no rack list, 90% was ROUNDED
       to the step, so at 10 kg on a 2.5 step 9 rounded back to 10 and the card read "deload to 10"
       from 10, and kept saying it, because the stall stayed true. Now one step down whenever 90%
       rounds back to the stalled weight; at the bottom of a rack there is nothing lighter, so no
       deload line, and the rules below decide. */
    const stalledW = last3[0]!.w;
    let dl = stalledW != null ? stepTo(stalledW * 0.9, increment, ladder) : null;
    if (dl != null && stalledW != null && dl >= stalledW) dl = stepDown(stalledW, increment, ladder);
    if (sameW && noProgress && !movedUpSince && last3[0]!.min! < top && stalledW != null && dl != null && dl < stalledW && dl > 0) {
      /* The reason carries its own evidence. "Stalled 3 sessions" is not something he can judge;
       * "3 sessions (3, 2 and 2 sets logged)" is, and it is the sentence that would have made the
       * front-squat misfire obvious on the card rather than in an audit. */
      const counted = last3.map((x) => x.sets).join(', ');
      return {
        weight: dl,
        reps: bottom,
        reason: `Stalled 3 sessions at ${last3[0]!.w} (${counted} sets logged): deload to ${dl}, build back up.`,
      };
    }
  }

  /* FAST CATCH-UP, since 2026-10-04 (coach review). A first weight that was far too light (the Smith
   * hip thrust starts from a June glute bridge, the step-up from a lunge) could only climb one step a
   * session, so a weight he does for 20 took months to reach. When EVERY working set beat the top of
   * the range by 3 or more reps, the next weight comes from the session's estimated max instead:
   * Epley off the weakest working set (every set reached it), solved for the TOP of the range, then
   * rounded DOWN to a weight that exists. Never less than one step. The reps go back to the bottom,
   * so the first set at the new weight leaves reps in hand: form over heavier. Not for a
   * counterweight lift, whose number runs the other way. */
  if (!assisted && minReps >= top + 3) {
    const e1 = ww * (1 + minReps / 30);
    const one = stepUp(ww, increment, ladder);
    const next = Math.max(one, floorLoad(e1 / (1 + top / 30), increment, ladder));
    if (next > ww) {
      return {
        weight: next,
        reps: bottom,
        reason: `Got ${wd} at ${ww}, well past ${top}: up to ${next}, back to ${bottom}.`,
      };
    }
  }

  if (minReps >= top) {
    /* HOLD ONE MORE SESSION WHEN THE RANGE DOES NOT EARN THE RUNG. See rungIsEarned above.
     *
     * Assistance lifts are exempt: the number goes DOWN there, so "the next rung demands a bigger
     * estimated max" is not what taking a step means, and the Epley comparison would be answering a
     * different question than the one asked. */
    /* `recAll` PRESENT, not `rec`. The stall detector above discards a session with fewer than two
     * logged sets, because a partial log is a missing session rather than a bad one. This question is
     * the opposite shape: it asks whether he has ALREADY earned the jump, and a session that shows
     * him at the top of the range is evidence of that whether he logged two sets or three.
     *
     * A caller that supplies no `recent` at all is not saying "no history", it is saying it is not
     * answering that question, so the hold does not apply and the old behaviour stands. Only the plan
     * route supplies it, and it always does. */
    const nextRung = assisted ? null : stepUp(ww, increment, ladder);
    if (
      recAll != null
      && nextRung != null
      && !rungIsEarned(ww, nextRung, bottom, top)
      && !toppedPreviousSession(recAll, ww, top, bottom)
    ) {
      return {
        weight: ww,
        reps: top,
        /* The instruction only, on the four-kinds rule. The percentage and why the range does not
           earn the jump are in the comment on rungIsEarned. */
        reason: `Do ${top} at ${ww} once more, then ${nextRung}.`,
      };
    }
    /* AN ASSISTANCE LIFT PROGRESSES DOWNWARD, and until 2026-08-28 nothing in the engine knew that.
     *
     * The assisted pull-up logs the COUNTERWEIGHT: less of it is harder, and getting stronger means
     * the number falls. Its own cue says so on the same card, in the same words he reads at the
     * machine: "it is the one number here that should go DOWN over time. When 6 feels easy, take
     * 10 lb of assistance off." The engine added. So the first time he got 8/8/8 at 40 lb the card
     * would have read "50 lb x 6, Hit 8/8/8 at 40: +10 lb", which is MORE help and an easier set,
     * directly contradicting the sentence underneath it. Found by 10-gym P1-5.
     *
     * `assistance: true` on the slot is the flag, and it is a fact about the machine rather than a
     * judgement about his training: on this equipment the weight opposes bodyweight instead of adding
     * to it. `check-ladder.mjs` inherited the same assumption and produced a finding out of it
     * (friday/assisted-pullup "+10 lb demands 60.0"), which is a report disagreeing with reality
     * rather than with a gate.
     *
     * Floored at one increment: a counterweight of zero is an unassisted pull-up, which is a
     * different exercise and a milestone he should reach on purpose rather than by the card silently
     * arriving there. */
    const next = assisted
      ? Math.max(increment, stepDown(ww, increment, ladder))
      : stepUp(ww, increment, ladder);
    /* NO STEP LEFT, since 2026-09-27. At the heaviest dumbbell `stepUp` returns the same weight,
     * and this branch printed "up to 90, the top of the rack" with the reps reset to the bottom of
     * the range: the same load for fewer reps, a step backwards dressed as progress. The lightest
     * counterweight did the same ("take 0 lb off, down to 10"). With nowhere to go, he holds the
     * weight at the top of the range. */
    if (assisted ? next >= ww : next <= ww) {
      return {
        weight: ww,
        reps: top,
        reason: assisted
          ? `Hit ${wd} at ${ww}, the least assistance here: hold at ${top}.`
          : `Hit ${wd} at ${ww}, the heaviest on the rack: hold at ${top}.`,
      };
    }
    const reason = assisted
      ? `Hit ${wd} at ${ww}: take ${r1(ww - next)} ${plan.unit ?? 'lb'} of assistance off, down to ${next}.`
      : `Hit ${wd} at ${ww}: up to ${next}, +${r1(next - ww)} ${plan.unit ?? 'lb'}.`;
    return { weight: next, reps: bottom, reason };
  }
  /* FELL SHORT: BACK TO A WEIGHT HE HAS DONE FOR EVERY SET, since 2026-10-04 (coach review). Two
   * triggers. Two or more working sets under the bottom of the range (the row, 175 x 6/6/5 in 8 to
   * 10). Or a ramp, one set at each weight, whose heavier set fell under the bottom (the bench on
   * 2026-10-03, 135 x 12, 155 x 9, 175 x 5): the working weight is then a single set, and three sets
   * of it is untested. Either way the card offers the heaviest weight his history shows done for
   * every working set (see provenTarget). On the shortfall it asks for the bottom of the range there;
   * on the ramp, the reps he actually did there. With nothing in the history, the rule below stands.
   *
   * `needed` is the number of sets he logged last time, held between 2 and 3: the engine has no
   * programme lookup, and that count is the work he is about to be asked for. A ramp whose top set
   * was IN the range (a first-try calibration that worked up to a set of 10) is not a trigger: that
   * top set is the weight he chose. */
  const below = repsAtWork.filter((r) => r < bottom).length;
  const overshot = workSets.length === 1 && sets.some((s) => s.weight != null
    && (assisted ? s.weight < ww : s.weight > ww) && (s.reps ?? 0) < bottom);
  /* ONE REP SHORT AND CLIMBING IS NOT A FAILED WEIGHT, since 2026-12-20 (audit of every ask since 11-18).
   * Four times this branch dropped him 10% or more after a near miss and four times he ignored it and
   * did more: hammer 20 x 9/9/9 was told 18 x 10, the plate incline 40 x 8/7/7 was told 35. It now
   * drops only when the typical set is two or more short, or when the session before at this weight
   * was no worse (no rep gained). Otherwise the weight holds and the card asks one more rep. */
  const missSorted = [...repsAtWork].sort((a, b) => a - b);
  const typical = missSorted[Math.floor((missSorted.length - 1) / 2)] ?? 0;
  const prevAtWw = (plan.recent ?? []).find((s) => s.date < (last?.date ?? '') && (s.sets ?? []).some((x) => x.weight === ww && (x.reps ?? 0) > 0));
  const repsAt = (s: LastSession) => (s.sets ?? []).filter((x) => x.weight === ww).map((x) => x.reps ?? 0).sort((a, b) => b - a);
  const gained = (() => {
    if (!prevAtWw) return true;
    const a = repsAt(last as LastSession), b = repsAt(prevAtWw);
    const k = Math.min(a.length, b.length);
    const sum = (xs: number[]) => xs.slice(0, k).reduce((t, x) => t + x, 0);
    return k > 0 && sum(a) > sum(b);
  })();
  /* A set that collapsed (3 or more under the bottom) is a real miss whatever the median says: 9/9/3 on
     a 10 floor drops (2026-12-20 adversary). */
  const realMiss = bottom - typical >= 2 || !gained || (missSorted[0] ?? bottom) <= bottom - 3;
  /* FAR SHORT: the typical set four or more under the range and no set of the session in it, at any weight
     (2026-12-21). Holding asks one more rep, which from there is four sessions away. His leg press, 170 x
     5/5/5 on a 10 floor; and a ramp of 140 x 8, 160 x 6, 180 x 5, which `below` missed because each weight
     had one set. Nearer misses keep their hold: the row 6/6/5 on 8, and 185 x 3 on 6. */
  const farShort = !assisted && bottom - typical >= 4 && sets.every((s) => (s.reps ?? 0) < bottom);
  if ((below >= 2 && realMiss) || overshot || farShort) {
    const needed = Math.max(2, Math.min(3, sets.length));
    const proven = provenTarget(plan.history ?? plan.recent ?? [last as LastSession], ww, bottom, top, needed, assisted, increment, ladder, plan.gymSince);
    /* NOT BELOW WHAT HE MADE LAST SESSION (2026-12-03): his RDL 80x8, 90x5, 90x6 fell back to the 61.2
       of September. The floor is the heaviest weight at which EVERY set he did reached the bottom of
       the range: 80x8 then 90s counts 80; 80x8, 80x5, 80x4 does not (he failed at 80 the same day). */
    const lastIn = assisted ? [] : sets.filter((s) => s.weight != null && (s.reps ?? 0) >= bottom && (s.weight as number) <= ww
      && sets.every((o) => o.weight !== s.weight || (o.reps ?? 0) >= bottom)).map((s) => s.weight as number);
    /* Rounded down like the proven weight, or the raw 60.3 of a converted log came back on the card
       through this branch once the proven weight was rounded under it (2026-12-05 adversary). */
    const lastRaw = lastIn.length ? Math.max(...lastIn) : null;
    const lastLoad = lastRaw != null ? floorLoad(lastRaw, increment, ladder) : null;
    const lastFloor = lastLoad != null && lastLoad > 0 && lastLoad <= lastRaw! ? lastLoad : null;
    if (proven && below >= 2 && lastFloor != null && proven.weight < lastFloor) {
      return { weight: lastFloor, reps: bottom, reason: `Got ${wd} at ${ww}, under ${bottom}: back to ${lastFloor} x ${bottom}, made in your last session.` };
    }
    if (proven) {
      const reps = below >= 2 ? bottom : proven.reps;
      /* NOT MORE THAN ~10% UNDER what he lifted, and never more than his best set says he can do for
         the bottom of the range (Epley: weight x (1 + reps/30)). 100x3/2/2 in 8 to 10 capped at 90 asked
         for a max of 114 when his best set says 110 (2026-12-03 adversary); this gives 85. */
      const bestE1 = Math.max(...sets.filter((s) => s.weight === ww).map((s) => ww * (1 + (s.reps ?? 0) / 30)));
      const capW = assisted ? proven.weight : Math.max(proven.weight, floorLoad(Math.min(ww * 0.9, bestE1 / (1 + bottom / 30)), increment, ladder));
      if (capW !== proven.weight) return { weight: capW, reps: bottom, reason: `Got ${wd} at ${ww}, under ${bottom}: ${capW} x ${bottom}.` };
      return {
        weight: proven.weight,
        reps,
        reason: below >= 2
          ? `Got ${wd} at ${ww}, under ${bottom}: ${proven.weight} x ${reps}, done for every set on ${shortDate(proven.date)}.`
          : `Last time was one set a weight: ${proven.weight} x ${reps}, done for ${needed} sets on ${shortDate(proven.date)}.`,
      };
    }
    /* NOTHING IN HIS HISTORY MADE THE RANGE, since 2026-12-21. The drop above needs a weight he has done for
       every set; a lift new at this gym has none, so a far miss fell through to "hold, build" and asked for
       170 x 6. The same ceiling as above gives the weight: his best set's estimated max at the bottom of
       the range, never more than 90% of what he lifted. Nothing lighter on the rack: the hold below stands. */
    if (farShort) {
      const bestE1 = Math.max(...workSets.map((s) => ww * (1 + (s.reps ?? 0) / 30)));
      const est = floorLoad(Math.min(ww * 0.9, bestE1 / (1 + bottom / 30)), increment, ladder);
      if (est > 0 && est < ww) return { weight: est, reps: bottom, reason: `Got ${wd} at ${ww}, under ${bottom}: ${est} x ${bottom}.` };
    }
  }

  /* ONE MORE REP THAN HIS TYPICAL SET, since 2026-10-04. This read `minReps < bottom ? bottom : top`,
   * so 8/8/8 on a pulldown in an 8 to 12 range put 12 on the card and prefilled it: four reps a set
   * in one session. It was then his BEST set plus one, which asks every set to beat the best one.
   * Since the coach review the same night it is the MEDIAN working set plus one (the lower middle on
   * an even count), never past the top of the range. The weight holds; it moves only from the
   * branches above. */
  const sorted = [...repsAtWork].sort((a, b) => a - b);
  const median = sorted[Math.floor((sorted.length - 1) / 2)]!;
  const goal = Math.min(top, median + 1);
  return { weight: ww, reps: goal, reason: `Got ${wd} at ${ww}: hold, build to ${goal}.` };
}
