-- Gym state, Neon Postgres (same project as Kitchen; gym_ prefix keeps the tables apart).
--
-- Only STATE lives here. The program itself (days/blocks/exercises/alts) is JSON in this repo,
-- same split as Kitchen: authored content is reviewable and gated by content/gym/validate.mjs,
-- logged history is not something a validator has an opinion about.
--
-- This is a straight port of HealthOS/healthos.db's schema (server/db.mjs), not a redesign: the
-- upsert-by-(date, exercise_id, set_idx) key and the append-only session/set split are both real
-- fixes already earned there (re-logging a set updates in place rather than duplicating; a set and
-- its session are separate rows so a session can exist before any set is entered). Existing history
-- moved over once, nothing re-derived or reset.

create table if not exists gym_session (
  id          bigserial primary key,
  date        text        not null,
  day         text,
  day_title   text,
  started_at  timestamptz,
  finished_at timestamptz,
  status      text        not null default 'active',
  unique (date, day)
);

create table if not exists gym_set (
  id                bigserial primary key,
  date              text        not null,
  day               text,
  exercise_id       text        not null,
  exercise_name     text,
  set_idx           int         not null,
  weight            real,
  reps              real,
  -- `rir real` was here and was DROPPED 2026-08-27, his call. It held a value in 0 of 569 rows for
  -- its whole life: written on every insert as null, carried by the upsert, selected back out, and
  -- read by nothing. Do not re-add it without an input that fills it. The RIR guide on /gym is
  -- separate content and stays.
  done              boolean     not null default false,
  swapped_from      text,
  logged_at         timestamptz,
  suggested_weight  real,
  suggested_reps    real,
  estimated         boolean,    -- null = not specified (treated as false downstream); true = recalled from memory, not measured live
  /* Was this logged through the off-plan capture box rather than prescribed. Added 2026-08-28.
   *
   * It is NOT part of the unique key, deliberately. Giving off-plan rows their own key space would
   * let an off-plan set and a prescribed set of the same exercise share an index, and the point of
   * the fix is that they never collide at all: `appendOffPlanSet` derives the index from what is
   * already in the table for that (date, exercise_id), inside the insert, so no client counter is
   * involved. The column is here so the two kinds stay distinguishable in the record forever.
   *
   * What it replaces: the client counted `extraLog.filter(...).length + 1`, and that state is never
   * rehydrated, so a reload restarted the counter at 1 and the upsert REPLACED the earlier set. It
   * could also overwrite a prescribed set outright, because the off-plan datalist offers every
   * catalogue name including exercises prescribed that same day. */
  off_plan          boolean     not null default false,
  unique (date, exercise_id, set_idx)
);
alter table gym_set add column if not exists off_plan boolean not null default false;
/* Two columns the app writes that were only ever in the live database. A database made from this file refused every set
 * (scripts/gym-stress.mjs found it, 2026-12-30). */
alter table gym_session add column if not exists sets_prescribed integer;
alter table gym_set add column if not exists fill_for text;
-- kg since 2026-11-18 (Smart Fit Pizarro). The lb history was converted once,
-- kept the typed numbers in weight_lb / suggested_weight_lb, and constrained unit to 'kg'.
alter table gym_set add column if not exists weight_lb real;
alter table gym_set add column if not exists suggested_weight_lb real;
alter table gym_set add column if not exists unit text not null default 'kg';
/* WHICH TAP MADE THIS ROW, since 2026-12-21. An added set (extras, Free, Home, Stations) has no index the
 * client could name, so its insert could not be repeated safely: when the answer was lost on a bad signal the
 * phone sent it again and the set was there twice, and a repeated "take it out" took a second, identical set.
 * The phone's queue key is unique per tap, so the same tap sent twice is one row. Null for card sets, which
 * have their own key (date, exercise, index), and for every row before that day: nulls never collide. */
alter table gym_set add column if not exists client_key text;
create unique index if not exists gym_set_client_key on gym_set (client_key);
/* WHEN HE TAPPED THE NUMBERS THIS ROW HOLDS, on the phone's clock, since 2026-12-21. A card set is written several
 * times (weight, reps, tick, a correction) and on a bad signal an older write can arrive last. upsertSet refuses a
 * write tapped before the one the row holds. Not logged_at, which stays at the time the set was DONE when a number
 * is corrected. Null on every row before that day and on added sets, which are never rewritten. */
alter table gym_set add column if not exists tapped_at timestamptz;
create index if not exists gym_set_ex_date on gym_set (exercise_id, date);
create index if not exists gym_set_date    on gym_set (date);

-- Deferred to the follow-up session per the migration phasing (swim log tab, body-weight card):
-- gym_swim, gym_body_weight. Schema for both is a straight copy of healthos.db's `swims` and
-- `body_weight` tables when that lands, not designed yet because the UI that would read them isn't
-- built yet either, and a state table nothing reads is exactly the kind of thing that goes stale.

-- Notes written during or after a session, added 2026-08-16. Silvio: "maybe a note place in the
-- end for when I find something that I wanna write it down or tell you."
--
-- Same job as the kitchen's cook_log: the ONLY record of what actually happened, in his words, at
-- the moment it happened. Everything else in this database is numbers he typed into boxes, which
-- cannot say "the racks were all taken" or "my knee felt off on the second set".
--
-- No exercise_id. He asked for one box at the END of the workout, not a note per exercise, and a
-- per-exercise note is a different feature with a different failure mode (nine empty boxes on
-- screen while he is trying to lift). `day` and `date` are enough to find the session it belongs to.
--
-- THAT PARAGRAPH WAS RIGHT ABOUT THE BOX AND WRONG ABOUT THE COLUMN, and the two got decided
-- together. See `exercise_id` and `kind` below, added 2026-08-31.
create table if not exists gym_note (
  id         bigserial primary key,
  date       text        not null,
  day        text,
  day_title  text,
  body       text        not null,
  handled    boolean     not null default false,  -- set true once an agent has acted on it
  created_at timestamptz not null default now()
);

/* WHAT HE DID, WHERE gym_set CANNOT SAY IT. Added 2026-08-31.
 *
 * THE MEASUREMENT THAT FORCED THIS. Between 2026-05-25 and 2026-08-25 the watch recorded 56
 * strength sessions and this database holds 33 days of sets, overlapping on 26; from 15 June to 2
 * August the watch has 24 and the app has 4. Re-queried 2026-08-31 and all three numbers hold.
 * Neither store is a superset of the other, so neither is ground truth, and every volume and
 * completion figure this project computes is calculated over the subset he happened to capture and
 * then presented as his training.
 *
 * THE HALF THESE COLUMNS FIX, and it is the smaller half: within a session that WAS captured, the
 * prose in this table already holds work the set table does not. Read out of the 37 rows on
 * 2026-08-31, in his words:
 *
 *   #10 "I ended up doing knee raises with rdl"          work added
 *   #16 "Db tri overhead is cable overhead tri today"    a variant substituted
 *   #23 "Single left rdl 40 8x3 Front barbell squat 115 8x3"   two lifts, weight x reps x sets,
 *                                                        typed into a PROSE BOX because the log for
 *                                                        them was somewhere else
 *   #33 "Hanging knee raises between overhead db 3x10"   work added, with its numbers
 *   #36 "Did farmer carry x2 x 120 s"                    work done, with its numbers
 *   #37 "Didn't do ever head extension because ..."      a deliberate decline
 *   #38 "Did 2 sets asisted dips x6"                     work added, with its numbers
 *    #7 "Not enough time for lat pull down, my fault"    a decline, for a different reason
 *
 * Eleven of thirty-seven rows are that. None of it is legible to anything that counts a set, and a
 * decline is invisible in the one way that matters most: an exercise with no gym_set row is
 * "he chose not to" and "nobody wrote it down" wearing the same face. On 2026-08-30 that ambiguity
 * produced a recommendation to DELETE single-leg-glute-bridge, which has 16 performed sets across 8
 * dates.
 *
 * `off_plan` on gym_set is 0 of 646 rows, re-queried 2026-08-31. THAT NUMBER IS NOT THE INDICTMENT
 * IT LOOKS LIKE and was nearly written up as one: the off-plan box shipped 2026-08-28 15:39 (commit
 * 17b66f9) and exactly ONE session has happened since. Every substitution above predates the box.
 * What the column shape fixes is the other four classes, which that box cannot express at all.
 *
 * NULLABLE, AND NULL MEANS HE DID NOT SAY. Never a guessed classification. The end-of-session box
 * writes both as null and is unchanged: src/app/gym/api/note/route.ts records his ruling that "the
 * moment it asks him to pick a type it stops being the thing he asked for", and the 37 existing
 * rows are NOT backfilled, because an agent reading his sentences and stamping a category on them
 * is the agent's opinion stored in his record.
 *
 * WHERE THE VALUES COME FROM: a control on the exercise CARD, collapsed, transplanted from the
 * kitchen's "Something is wrong with this step" (src/app/kitchen/[id]/CookClient.tsx), which has
 * carried a three-way `kind` on cook_log since it shipped and is the shape this is copied from.
 * `exercise_id` costs zero taps because the card knows which exercise it is. That is the whole
 * reason the column can exist without the nine-boxes failure the paragraph above feared: the box is
 * behind one button that says nothing until it is pressed.
 *
 * THE ENUM IS THREE VALUES AND THEY ARE DERIVED, not designed. Grouping the 37 rows by what they
 * actually are gives five clusters; two of them (form-and-feel, equipment reality) already have a
 * working channel through the note box and scripts/gym-notes.mjs, so they stay prose. These three
 * are the ones that change a NUMBER:
 *
 *   did      he did something here the prescription does not describe
 *   skipped  he deliberately did not do this, and why
 *   question he is asking about this exercise, attached to the exercise so nobody has to guess
 *            which one (#6 #8 #9 #13 #17 all required that guess)
 *
 * ONE DEFINITION, in src/lib/gym/note-kinds.ts, and this CHECK is the second copy on purpose: the
 * route validates so a bad request is refused with a 400, and the constraint is here so a second
 * writer added later cannot put a fourth value in the column. A check in one route protects one
 * route, which is the argument bike_ride's resistance bound already makes above.
 *
 * NOTHING SUBTRACTS FROM A VOLUME FIGURE ON THIS COMMIT. A `skipped` row is a fact recorded, not a
 * correction applied: wiring it into the coverage arithmetic changes what every number on /health
 * means, and it may not be done in the same change that starts collecting the data, or the first
 * week of capture would move the numbers while looking like a programme effect. */
alter table gym_note add column if not exists exercise_id text;
alter table gym_note add column if not exists kind        text;
alter table gym_note drop constraint if exists gym_note_kind_known;
alter table gym_note add  constraint gym_note_kind_known
  check (kind is null or kind in ('did', 'skipped', 'question'));

/* The same for a note: one draft is one row, however many times it is sent. See gym_set.client_key. */
alter table gym_note add column if not exists client_key text;
create unique index if not exists gym_note_client_key on gym_note (client_key);
create index if not exists gym_note_date on gym_note (date desc);
/* Partial, because the only query that wants it asks "what happened to THIS exercise" and every
   note without an exercise is noise to that question. 26 of 37 rows are null here today. */
create index if not exists gym_note_exercise on gym_note (exercise_id, date desc)
  where exercise_id is not null;

-- The bike, added 2026-08-27. THE ONLY TABLE HERE THE WATCH CANNOT FILL.
--
-- Every other number in this database arrives from the Samsung export or from a box he types on a
-- page that already exists. The bike has neither: src/lib/gym/session.ts:135 says of a bike session
-- "no rpm, no power, no resistance", the watch contributes a heart rate and nothing else, and the
-- resistance level is the one number the session is actually steered by. So the app starts owning
-- what the watch cannot see. This is the only new WRITE PATH in the training redesign
-- (docs/TRAINING-REDESIGN-PLAN-2026-08-26.md, D2).
--
-- NO PAGE READS THIS YET, and that is the plan's intent: /bike is Phase C. The API ships first so
-- the gates around it are built while somebody is looking at them, rather than bolted on afterwards.
-- "Afterwards" is how /gym/api/note shipped outside the probe harness on 2026-08-16 and the first
-- test posted into the real training log.
--
-- FOUR LEVELS, NOT ONE. The plan said a single `resistance` column. Checking that against what the
-- session actually asks him to do killed it: content/gym/conditioning.json, cue "Do not touch the
-- resistance before 2:00", ends "Write down the level you finished each effort on, so next week
-- starts from real numbers." That is four numbers, one per interval of the Norwegian 4x4, and the
-- whole point of writing them down is the comparison across weeks that one column throws away at
-- the moment of entry. Silvio chose the four on 2026-08-27, asked directly. THIS IS A DEVIATION
-- FROM THE PLAN'S LETTER and it is recorded here rather than only in a handoff.
--
-- An array rather than r1/r2/r3/r4 because the session has two published shapes: four rounds at 43
-- minutes, three at 31 when the morning is tight. Four columns make a three-interval ride carry a
-- null that means "did not happen" in the same slot where a null would otherwise mean "did not
-- write it down". A list of the intervals that happened cannot express the difference wrongly.
--
-- 1 TO 20 is his bike's dial, answered 2026-08-27 and recorded in content/gym/equipment.json, which
-- until that day said "No resistance scale recorded yet". The bound is enforced here as well as in
-- the route, because a check in one route protects one route.
--
-- A HISTORY with no unique key on `date`, the same shape as gym_swim_baseline. Two rides in a day
-- is unlikely but not wrong, and a unique key would refuse the real one to prevent a duplicate that
-- has not happened yet.
--
-- `bike_ride`, not `gym_bike_ride`: the prefixes in this shared Neon database are per APP, and bike
-- becomes its own route in Phase C. gym_swim_baseline keeps its gym_ prefix for the opposite
-- reason, that renaming a live table holding the only copy of a number buys nothing.
create table if not exists bike_ride (
  id          bigserial   primary key,
  date        text        not null,
  minutes     integer     not null,
  -- One entry per interval, in order, holding the level he FINISHED that interval on. Expect the
  -- number to fall across a session: conditioning.json says so, and says it is not a failure.
  resistance  integer[]   not null,
  -- How hard the whole ride felt, 1 to 10, optional. The watch already records what his heart did;
  -- this is the half it cannot see. Null means he did not say, never "easy".
  effort      integer,
  note        text,
  created_at  timestamptz not null default now(),
  constraint bike_ride_minutes_sane   check (minutes > 0 and minutes <= 300),
  constraint bike_ride_effort_scale   check (effort is null or effort between 1 and 10),
  /* cardinality, not array_length: array_length('{}', 1) is NULL, and a CHECK that evaluates to
     NULL PASSES, so the obvious spelling would have accepted a ride with no intervals at all. */
  constraint bike_ride_levels_flat    check (array_ndims(resistance) = 1),
  constraint bike_ride_levels_count   check (cardinality(resistance) between 1 and 8),
  /* array_position searches with IS NOT DISTINCT FROM semantics, so it genuinely finds a NULL
     element and this rejects {12, null, 11}. Without it the scale check below is not enough: a
     containment test involving NULL does not reliably return false. */
  constraint bike_ride_levels_filled  check (array_position(resistance, null::integer) is null),
  constraint bike_ride_levels_scale
    check (resistance <@ '{1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20}'::integer[])
);
create index if not exists bike_ride_date on bike_ride (date desc);

-- ONE LINE AND SMALL CHANGES AFTER A WORKOUT, 2026-12-24 (his ask: "something could trigger and analyze what happened and
-- then improve for the next time"). scripts/gym-review.mjs writes one row per workout; /gym shows `line` before the next
-- one and uses `adjust` ([{ id, w, r, why }]) the next time he does that lift. written_by 'plain' = nobody answered and
-- the line is only the facts. The page works without this table.
create table if not exists gym_review (
  id          bigserial   primary key,
  date        text        not null,
  day         text        not null,
  line        text        not null,
  adjust      jsonb       not null default '[]'::jsonb,
  written_by  text        not null default 'agent',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
alter table gym_review add column if not exists updated_at timestamptz not null default now();
-- seen: a fingerprint of the sets the line is about, so a set corrected or received later is looked at again.
-- mailed_at: the email about three lines in a row that nobody wrote went out, once.
alter table gym_review add column if not exists seen text;
alter table gym_review add column if not exists mailed_at timestamptz;
create unique index if not exists gym_review_one on gym_review (date, day);

-- EVERY TAP ON /gym, 2026-12-26 (his ask: "map every single micro interaction to understand what's happening"). One row a batch:
-- taps = [{ at, what, lift, set, x, y, h }]. Written by src/app/gym/use-taps.ts, read by scripts/gym-taps.mjs. No note text in it.
create table if not exists gym_tap (
  key         text        primary key,
  date        text        not null,
  taps        jsonb       not null,
  created_at  timestamptz not null default now()
);
create index if not exists gym_tap_date on gym_tap (date);
