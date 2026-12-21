#!/usr/bin/env node
/**
 * THE LADDER GATE. Does completing a rep range actually earn the next weight?
 *
 *   node scripts/check-ladder.mjs          report and exit non-zero on any gap
 *   node scripts/check-ladder.mjs --quiet  only print gaps
 *
 * THIS GATE IS AN INTERNAL CONSISTENCY CHECK ON A MODEL, NOT A CLAIM ABOUT HIS BODY, and that
 * distinction was written in on 2026-09-01 because HE RAISED IT HIMSELF, by email:
 *
 *   "I know it's mathematically possible saying, if you are doing 8 reps of 180, that means that you
 *    can do 3 reps of I don't know 200. Numerically I guess it makes sense because of one repetition
 *    max or whatever, but for me I don't think... that might be a little risk that I'm hesitant to."
 *
 * He is right to hesitate, and the reason is on this disk. All 114 files in
 * HealthOS/knowledge/sources/ were grepped for Epley, Brzycki, "predicted 1RM" and "rep max equation"
 * on 2026-09-01. **ZERO HITS IN ANY PAPER.** The only files naming Epley are this project's own
 * working notes, which apply the formula and never validate it. So the error band on the arithmetic
 * below is UNMEASURED here.
 *
 * That does not make the gate worthless: a rung that cannot be reached from the one below is a real
 * defect in the app's own instructions whatever the model's accuracy, which is what it was built to
 * catch and did catch eight times. But NOTHING IN THIS PROJECT MAY TELL HIM "you can lift X" ON THIS
 * FILE'S AUTHORITY, and a rep range must never be widened purely to satisfy it when his own logged
 * rep counts say otherwise. On 2026-09-01 the heavy squat went to 5 to 7 and the heavy RDL to 6 to 8
 * for exactly that reason: those are the rep counts he actually performs most (squat 5x9 sets, 6x9,
 * 7x8; RDL 6x16, 8x9), and they satisfy this gate as a consequence rather than as a target.
 * See HealthOS/knowledge/sources/LOAD-VS-REPS-AND-OVERLOAD-2026-09-01.md.
 *
 * WHY THIS EXISTS. Double progression tells him to hold a weight until he hits the TOP of the rep
 * range on every working set, then add one increment and drop back to the BOTTOM. That is only a
 * ladder if each rung is reachable from the one below. Using Epley (e1RM = w * (1 + reps / 30)):
 *
 *   banked   = w * (1 + top / 30)                  what maxing out the range is worth
 *   demanded = (w + increment) * (1 + bottom / 30) what the next rung asks for on rep one
 *
 * When banked < demanded, doing everything the app asks still does not earn the jump. He takes it,
 * fails it, drops back, and oscillates forever, and the app looks like it is lying to him.
 *
 * Measured 2026-08-22: EIGHT of fifteen logged lifts were in that state, every one of them a
 * dumbbell or cable movement where 5 lb is a big fraction of the load. The overhead press is the
 * proof and it is the only main lift that has not moved all year:
 *
 *   2026-05-26  60x10 60x10 60x10   e1RM 80
 *   2026-06-03  65x8  65x8  65x8    e1RM 82
 *   2026-06-10  60x10 60x9          e1RM 80
 *   2026-07-24  65x7  65x8  65x8    e1RM 82
 *   2026-08-09  65x7  65x7  65x6    e1RM 80
 *   2026-08-17  60x8  60x6          e1RM 76
 *
 * At 65 lb, three sets of ten banks 86.7 and the jump to 70 demands 88.7. The rung was out of
 * reach even on a perfect session. Meanwhile every barbell lift, where 5 lb is 3% of the load
 * rather than 8%, climbed: squat 135x10 to 185x6, RDL 165x8 to 225x4.
 *
 * WHY IT IS NOT IN validate.mjs. That file is offline and zero-dependency by design, and this check
 * needs his real working weights out of Neon. The gap depends on the load: the same rep range is
 * fine at 165 lb and broken at 65 lb.
 *
 * The two ways to close a gap, in order of preference:
 *   1. A SMALLER INCREMENT, if the equipment has one. Only claim it from weights he has actually
 *      logged. The cable stack is 2.5 lb because he has logged 72.5 and 87.5 on it.
 *   2. A WIDER REP RANGE (`rangeWidth` on the exercise). Dumbbells are 5 lb and that is the floor
 *      in this building, so the range has to absorb the jump instead.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@neondatabase/serverless';
import { databaseUrl } from './lib/db-url.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const QUIET = process.argv.includes('--quiet');

const url = databaseUrl();
if (!url) {
  console.error('check-ladder: no database URL. Set GYM_DATABASE_URL or provide .env.local.');
  process.exit(2);
}

const program = JSON.parse(readFileSync(join(ROOT, 'content/gym/program.json'), 'utf8'));
/* The catalogue, for the alias resolution below. One exercise can carry two ids in gym_set and this
   script has to agree with the app about which rows are its history. */
const movements = JSON.parse(readFileSync(join(ROOT, 'content/gym/movements.json'), 'utf8'));
const equipment = JSON.parse(readFileSync(join(ROOT, 'content/gym/equipment.json'), 'utf8'));

/* THE NEXT WEIGHT IS A RUNG, NOT AN ADDITION, and this script asked for the wrong one on every
   dumbbell lift under 20 lb. `w + increment` is the question "what does the arithmetic give"; the
   question that matters is "what is the next dumbbell on the rack". His rack steps by 2.5 up to 20
   and by 5 after, so at 12.5 lb this demanded the e1RM for 17.5 while the engine, rounding to the
   nearest 5, was actually going to ask for 20. Two numbers, neither of them the rack.

   Same source as src/lib/gym/ladder.ts and the same reasoning as the alias block below: read the
   catalogue and equipment.json directly rather than importing src/, which would drag the module
   graph into a script that is offline by design. Neither copy holds a fact the other could
   contradict, only the same lookup. */
const DUMBBELL_LADDER = [...new Set(
  (equipment.portable?.dumbbells?.ladder ?? []).filter((n) => typeof n === 'number' && n > 0),
)].sort((a, b) => a - b);
const IMPLEMENT = new Map();
for (const movement of Object.values(movements.movements)) {
  for (const v of movement.variants) {
    if (!v.implement) continue;
    for (const id of [v.id, ...(v.aliases ?? [])]) IMPLEMENT.set(id, v.implement);
  }
}
/** The weight the engine will actually suggest next, which is what this check has to measure. */
const nextWeight = (id, w, increment) => {
  if (IMPLEMENT.get(id) !== 'dumbbell' || !DUMBBELL_LADDER.length) return w + increment;
  return DUMBBELL_LADDER.find((x) => x > w) ?? w;
};
const DEFAULT_WIDTH = 2;
/* THE GYM'S UNIT AND STEP, since 2026-11-18 (Smart Fit Pizarro, kg). gym_set is kg from that day
   (content/gym/migrate-to-kg.mjs). The default step is the pair of smallest plates, 2.5 kg, where it was
   5 lb; machines, cables and the Smith only count sets from equipment.since, because a Calgary pin is
   not a Pizarro pin. Same rules as src/lib/gym/ladder.ts, read here from the same file. */
const UNIT = equipment.weightUnit === 'kg' ? 'kg' : 'lb';
const PLATES = equipment.barbell?.plates ?? [];
const DEFAULT_STEP = PLATES.length ? 2 * Math.min(...PLATES) : 5;
const SINCE = equipment.since ?? '1970-01-01';
const GYM_BOUND = new Set(['machine', 'cable', 'smith']);
const LOOKBACK_DAYS = 90;
/** Above this many prescribed reps the Epley estimate is not trustworthy. See the note at its use. */
const EPLEY_LIMIT = 15;
const e1rm = (w, reps) => w * (1 + reps / 30);
/** Within 3% counts as earned: the same number as RUNG_TOLERANCE in src/lib/gym/progression.ts
 *  (2026-12-21, engine audit F7: one rep is about 3.3% of an Epley estimate). progression.test.ts
 *  fails if the two differ. */
const RUNG_TOLERANCE = 0.97;

const client = new Client(url);
await client.connect();
const { rows } = await client.query(
  `select exercise_id, weight, count(*)::int n, max(date) last_date
     from gym_set
    where done = true and reps > 0 and weight is not null and weight > 0
      and date >= (current_date - ($1 || ' days')::interval)::text
    group by 1, 2`,
  [String(LOOKBACK_DAYS)],
);
await client.end();
for (let i = rows.length - 1; i >= 0; i--) {
  if (GYM_BOUND.has(IMPLEMENT.get(rows[i].exercise_id) ?? '') && String(rows[i].last_date) < SINCE) rows.splice(i, 1);
}

/* The weight he actually WORKS at, not his best single: the most-used load, ties going to the
   lighter one. Same rule as workingWeight() in src/lib/gym/progression.ts, deliberately, because a
   check that measures something the engine does not use would pass while the engine still fails. */
const working = new Map();
for (const r of rows) {
  const cur = working.get(r.exercise_id);
  const w = Number(r.weight);
  if (!cur || r.n > cur.n || (r.n === cur.n && w < cur.w)) working.set(r.exercise_id, { w, n: r.n });
}

/* ALIASES RESOLVE HERE TOO, since 2026-08-28, because otherwise this script and the app disagree
   about what he has lifted.
   
   One exercise can hold two ids in gym_set: a swap to an ALT logs the alt's id, and some alts were
   aliases of the slot's own variant. The calf raise had twelve bodyweight sets under
   `standing-calf-raise` and three at 180 to 210 lb under `machine-calf-raise`, and this script
   printed it under "not yet logged, nothing to check against" while the card offered him about 5 lb.
   
   `src/lib/gym/equivalent-ids.ts` fixed the app's three history reads the same day. This is the
   FOURTH reader of that table and it is the one an agent runs before touching /gym, so leaving it
   unaware would have kept the wrong answer in front of whoever is about to change something. Two
   readers of one table with two definitions of "this exercise's history" is the shape this whole
   defect had in the first place.
   
   Written here rather than imported: this script is offline by design and reaching into src/ would
   drag the module graph in. The catalogue is the shared authority either way, so neither copy holds
   a fact the other could contradict, only the same lookup. */
{
  const family = new Map();
  for (const movement of Object.values(movements.movements)) {
    for (const v of movement.variants) {
      const ids = [v.id, ...(v.aliases ?? [])];
      for (const id of ids) family.set(id, ids);
    }
  }
  for (const [id, ids] of family) {
    if (working.has(id)) continue;
    /* The heaviest-used sibling stands in, chosen by the same most-used-load rule as above so the
       answer cannot depend on which name he happened to tap. */
    let best = null;
    for (const sib of ids) {
      const w = working.get(sib);
      if (!w) continue;
      if (!best || w.n > best.n || (w.n === best.n && w.w < best.w)) best = w;
    }
    if (best) working.set(id, best);
  }
}

/* THE CAP content/gym/validate.mjs ENFORCES on `rangeWidth`, duplicated here as a number rather than
   imported, because this script runs standalone against a database while that file is a build gate
   that reads none. If it changes there and not here, this tool goes straight back to recommending
   what the gate refuses, which is what it did for the week to 2026-09-04. validate.test.mjs asserts
   the two agree. */
const MAX_LEGAL_WIDTH = 8;

const gaps = [];
const checked = [];
const unlogged = [];
const outOfScope = [];
for (const [dayKey, day] of Object.entries(program.days)) {
  for (const block of day.blocks) {
    for (const ex of block.exercises) {
      if (ex.log === false || ex.progression !== 'weight') continue;
      const bottom = parseInt(String(ex.reps), 10);
      if (!Number.isFinite(bottom) || bottom <= 0) continue;
      /* EPLEY IS NOT VALID UP HERE, so neither is this check. Added 2026-08-22, twenty minutes
         after the check itself, when it fired on the farmer carry: 40 "reps" of a carry are SECONDS
         (his ruling on 2026-08-27, closing notes #17 and #19; this comment said STEPS until then,
         which was one of the three answers that were live at once), and 50 lb times (1 + 40/30) is
         not an estimated one-rep max, it is a meaningless number. It
         then demanded a 47-step carry to earn the next dumbbell. Every rep-to-max formula of this
         shape is fitted on sets of roughly one to ten and drifts badly past twelve to fifteen, so
         anything prescribed above fifteen is out of scope and says so rather than being silently
         wrong. Carries and long holds progress on load and on distance, which nobody needs an
         equation for. */
      if (bottom > EPLEY_LIMIT) { outOfScope.push(`${dayKey}/${ex.id} (${bottom} reps, above the Epley limit)`); continue; }
      const width = ex.rangeWidth != null ? Number(ex.rangeWidth) : DEFAULT_WIDTH;
      const top = bottom + width;
      const increment = ex.increment != null ? Number(ex.increment) : DEFAULT_STEP;
      /* AN ASSISTANCE LIFT IS OUT OF SCOPE FOR THIS CHECK, added 2026-08-28.
         The assisted pull-up logs COUNTERWEIGHT: less of it is harder, so the next rung is
         `w - increment`, not `w + increment`, and every quantity below has its sign inverted. This
         check produced a finding out of the wrong assumption ("friday/assisted-pullup at 40 lb: 6-8
         banks 50.7 but +10 lb demands 60.0"), which is a report disagreeing with reality rather than
         with a gate, and 03-gym recorded that finding as real. It is not.
         Declared out of scope rather than inverted, for the same reason the Epley limit above is a
         refusal and not a correction: e1RM against a counterweight is not a quantity anyone has
         validated, and inventing an equation to keep a line in a report is how the carry's 47-step
         demand happened. The engine handles the direction; this says it cannot judge it. */
      if (ex.assistance) { outOfScope.push(`${dayKey}/${ex.id} (assistance, counterweight goes down)`); continue; }
      const cur = working.get(ex.id);
      if (!cur) { unlogged.push(`${dayKey}/${ex.id}`); continue; }
      const next = nextWeight(ex.id, cur.w, increment);
      const banked = e1rm(cur.w, top);
      const demanded = e1rm(next, bottom) * RUNG_TOLERANCE;
      const row = { dayKey, id: ex.id, name: ex.name, w: cur.w, bottom, top, increment, next, step: next - cur.w, banked, demanded, margin: banked - demanded };
      checked.push(row);
      /* AT THE TOP OF THE RACK THERE IS NO NEXT RUNG, so there is nothing to reach and nothing to
         report. The engine holds him at 90 lb rather than asking for 95, and a "ladder does not
         close" finding on a lift that has no next weight is a finding with no available fix. */
      if (row.step <= 0) continue;
      if (row.margin < 0) {
        /* THE WIDTH THAT WOULD CLOSE IT, CAPPED AT WHAT validate.mjs WILL ACCEPT. Capped since
           2026-09-05, and before that this tool spent a week recommending a change the build gate
           refuses.

           It printed `"rangeWidth": 11` for the lateral raise. validate.mjs caps that field at 8 and
           says why, with a source: a 12 to 23 rep window is past Iversen's 15 RM ceiling and stops
           being a lateral raise. So one gate named the fix and the other forbade it, both were
           individually right, and the lift sat broken in the gap between them for six of the seven
           days to 2026-09-04 while this exact sentence was written into a log file nobody opens.

           `needWidth` is null when no legal width closes the ladder, and the message below then says
           what the engine actually does instead. A tool that recommends work another gate will
           reject is worse than a tool that says nothing: the recommendation is free and the rejection
           arrives after the work is done. gym-catalogue.mjs carries that same lesson about pairings,
           in its own words. This is the same failure from the other side. */
        let need = width;
        while (need < MAX_LEGAL_WIDTH && e1rm(cur.w, bottom + need) < demanded) need++;
        row.needWidth = e1rm(cur.w, bottom + need) >= demanded ? need : null;
        gaps.push(row);
      }
    }
  }
}

if (!QUIET) {
  console.log(`ladder check, working weights from the last ${LOOKBACK_DAYS} days\n`);
  /* `step` and `next`, NOT `inc`. On a dumbbell lift `increment` is no longer the distance to the
     next weight and printing it under a column called "inc" beside a demand computed from the rack
     would be two numbers that disagree, in a report whose whole job is being trusted about numbers.
     A `step` of 0 means the top of the rack: there is no next rung and nothing to reach. */
  console.log('exercise                       day        reps  working   next   step   banked  demanded   margin');
  for (const r of checked.sort((a, b) => a.margin - b.margin)) {
    console.log(
      `${r.id.padEnd(30)} ${r.dayKey.padEnd(9)} ${`${r.bottom}-${r.top}`.padStart(6)} `
      + `${String(r.w).padStart(8)} ${String(r.next).padStart(6)} ${(r.step > 0 ? `+${r.step}` : 'top').padStart(6)} `
      + `${r.banked.toFixed(1).padStart(8)} ${r.demanded.toFixed(1).padStart(9)} `
      + `${r.step > 0 ? (r.margin >= 0 ? '+' : '') + r.margin.toFixed(1) : '-'}`,
    );
  }
  /* "NEW EXERCISE" AND "RENAMED EXERCISE WHOSE HISTORY IS STRANDED" LOOKED THE SAME HERE, and they
     have opposite fixes. This line printed nine slots under "not yet logged, nothing to check
     against" on 2026-08-28, and three of them were movements he had done three days earlier under
     the id they replaced. The audit that found it (10-gym P1-2) asked for exactly this: the report
     must name the orphan pairs rather than folding them into the unlogged list.

     Two directions, because a rename can be recorded or not:
       DECLARED   the slot carries `formerIds` and the old id still holds rows. Named, with what is
                  in them, so the next reader knows the history exists and where.
       UNDECLARED an id in gym_set with recent rows that program.json no longer knows at all. That
                  is a rename nobody wrote down, and it is the state this whole finding came from.
                  It cannot be caught in validate.mjs, which has no database by design. */
  /* FOURTEEN DAYS, AND THE CAP SAYS IT IS A CAP. Its first run over the full 90-day window returned
     eleven ids, and nine of them were a programme retired in June: a retired exercise is not a
     stranded rename, it is an exercise he stopped doing, and a report whose first live output is
     nine-elevenths noise is one nobody reads twice. The two real ones were the two most recent, and
     the incident this exists to catch had three days between the last set and the rename. */
  const ORPHAN_WINDOW_DAYS = 14;
  const lastSeen = new Map();
  for (const r of rows) {
    const d = String(r.last_date ?? '');
    if (!lastSeen.has(r.exercise_id) || d > lastSeen.get(r.exercise_id)) lastSeen.set(r.exercise_id, d);
  }
  const cutoff = new Date(Date.now() - ORPHAN_WINDOW_DAYS * 86400000).toISOString().slice(0, 10);

  const orphanLines = [];
  const undeclared = new Map(
    [...lastSeen].filter(([, d]) => d >= cutoff).map(([id, d]) => [id, d]),
  );
  const declaredFormer = new Set();
  for (const [dayKey, day] of Object.entries(program.days)) {
    for (const block of day.blocks) {
      for (const ex of block.exercises) {
        for (const f of ex.formerIds ?? []) {
          declaredFormer.add(f);
          const w = working.get(f);
          if (w) orphanLines.push(`  ${dayKey}/${ex.id} has no rows of its own; its predecessor ${f} works at ${w.w} ${UNIT} over ${w.n} set(s). Declared, so this is known.`);
        }
        /* The whole alias family, not just the two ids written here. `machine-calf-raise` is an
           alias of `standing-calf-raise`, so `equivalent-ids.ts` already merges their histories on
           every read and it is not stranded. Reporting it would be this script disagreeing with the
           app about what counts as one exercise, which is the fault the alias block above exists to
           prevent. */
        for (const id of [ex.id, ...(ex.alts ?? []).map((a) => a.id)]) {
          undeclared.delete(id);
          for (const movement of Object.values(movements.movements)) {
            for (const v of movement.variants) {
              const fam = [v.id, ...(v.aliases ?? [])];
              if (fam.includes(id)) for (const s of fam) undeclared.delete(s);
            }
          }
        }
      }
    }
  }
  for (const f of declaredFormer) undeclared.delete(f);

  if (unlogged.length) console.log(`\nnot yet logged, nothing to check against: ${unlogged.join(', ')}`);
  if (orphanLines.length) {
    console.log('\nhistory under a former id, so "first time" on the card is a rename and not a fact:');
    for (const l of orphanLines) console.log(l);
  }
  if (undeclared.size) {
    console.log(`\nIDS LIFTED IN THE LAST ${ORPHAN_WINDOW_DAYS} DAYS THAT program.json NO LONGER KNOWS, and no slot claims as a formerId:`);
    for (const [id, when] of undeclared) {
      const w = working.get(id);
      console.log(`  ${id}  last ${when}${w ? `, works at ${w.w} ${UNIT} over ${w.n} set(s)` : ''}`);
    }
    console.log('  Either a slot was renamed and nothing recorded it, which is 10-gym P1-2 happening again,');
    console.log('  or it is an off-plan exercise he typed into the capture box, which is fine and needs nothing.');
  }
  // Never a silent skip: a check that quietly drops rows reads as coverage it does not have.
  /* The reason travels with each ENTRY rather than in this heading, since 2026-08-28. The heading
     read "above N reps, where the estimate stops holding", and that became false the moment a second
     reason for skipping existed: the assisted pull-up is skipped because it logs counterweight, not
     because of its rep count. A heading asserting otherwise is a small lie inside a report whose
     whole job is being trusted about numbers. */
  if (outOfScope.length) {
    console.log(`\ndeliberately not checked, reason per entry: ${outOfScope.join(', ')}`);
  }
}

if (gaps.length) {
  console.error(`\n${gaps.length} lift(s) whose next weight is unreachable from the top of their own rep range:`);
  for (const r of gaps) {
    r.fix = r.needWidth != null
      ? `Widen it: set "rangeWidth": ${r.needWidth} (reps ${r.bottom} to ${r.bottom + r.needWidth}), which is inside the cap validate.mjs enforces.`
      : `No legal rep window closes this one, so THE ENGINE HANDLES IT: suggest() holds him at the top of the range for a `
        + `second session before taking a rung the range does not bank. Nothing to change in program.json. Edit the data only `
        + `if a smaller step exists on this equipment that he has actually used.`;
    console.error(
      `  ${r.dayKey}/${r.id} at ${r.w} ${UNIT}: ${r.bottom}-${r.top} banks ${r.banked.toFixed(1)} but the next rung, `
      + `${r.next} ${UNIT} (+${r.step}), demands ${r.demanded.toFixed(1)}. ${r.fix}`,
    );
  }
  /* EXIT 0 WHERE THE ENGINE ALREADY ANSWERS IT. This exited 1 on the lateral raise for six of the
     seven days to 2026-09-04, from inside the health sync, into a log nobody opens, naming a fix
     the build gate refuses. A red nobody can clear teaches people to ignore the red. It still
     exits 1 the moment a gap appears that a legal rep window WOULD close, because that one is a
     real edit somebody has to make. */
  if (gaps.some((r) => r.needWidth != null)) process.exit(1);
  console.error(`
Every one of those is handled by the second-session hold in the engine (RUNG_NOT_EARNED in src/lib/gym/progression.ts). Reported, not failing.`);
}
/* "EVERY LADDER CLOSES" HAS TO STAY A TRUE SENTENCE. The moment the exit above stopped being
   unconditional, this line began printing directly under a gap the same run had just reported.
   That is the defect this repo keeps finding on its own pages: a sentence sitting three lines
   above the table that disproves it. It now says what is true in both states. */
if (gaps.length) {
  console.log(`\n${checked.length} logged lift(s) checked, ${gaps.length} whose ladder does not close and is held by the engine instead.`);
} else {
  console.log(`\n${checked.length} logged lift(s) checked, every ladder closes.`);
}
