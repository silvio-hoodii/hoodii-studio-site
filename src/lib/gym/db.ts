import 'server-only';
import { neon } from '@neondatabase/serverless';
import { equivalentIds } from './equivalent-ids';
import { asNoteKind, type NoteKind } from './note-kinds';
import excludedSets from '../../../content/gym/excluded-sets.json';
import { excludedSetIds } from './excluded-sets';
import { alreadyEndedSql, effectiveStatusSql, finishStampSql, isOpenSql, lastActivitySql, LIVE_HOURS } from './session-end.mts';

// Same underlying Neon database as Kitchen (KITCHEN_DATABASE_URL), gym_ prefixed tables, see
// content/gym/schema.sql. GYM_DATABASE_URL is the self-documenting name for this module, but the
// Vercel CLI env write silently stored an empty value on 2026-08-10 (see
// reference_vercel_env_write_broken_use_dashboard_or_token memory) so this falls back to the var
// that IS reliably set on Vercel today. Both point at the same connection string; there is no actual
// separate database. Safe to remove the fallback once GYM_DATABASE_URL is confirmed set via the
// Vercel dashboard (`vercel env pull` and grep for a non-empty value, don't trust the CLI's success
// message).
const DATABASE_URL = process.env.GYM_DATABASE_URL || process.env.KITCHEN_DATABASE_URL;
if (!DATABASE_URL) {
  throw new Error('GYM_DATABASE_URL (or KITCHEN_DATABASE_URL as fallback) is not set');
}

export const sql = neon(DATABASE_URL);

/* WHEN A SESSION ENDED, read through src/lib/gym/session-end.mts and nowhere else. Compile-time
   constants with no input in them, so `sql.unsafe` (same reasoning as PERFORMED below). `s` is the
   gym_session alias every query here uses. */
const LAST_ACTIVITY = sql.unsafe(lastActivitySql('s'));
const CLOSE_AT = LAST_ACTIVITY;
const SESSION_OPEN = sql.unsafe(isOpenSql('s'));
const SESSION_STATUS = sql.unsafe(effectiveStatusSql('s'));
const FINISH_STAMP = sql.unsafe(finishStampSql('s'));
const ALREADY_ENDED = sql.unsafe(alreadyEndedSql('s'));

const num = (v: unknown): number | null => (v === '' || v === null || v === undefined ? null : Number(v));

/** Sets the programme asks for on a given day, right now, counting every logged exercise in every
 *  block including partners and the primer.
 *
 *  This is the SAME definition as the "0/29 sets" counter on the page (GymClient's `totals`), on
 *  purpose: the history row has to be comparable to the number he watched all session. If that
 *  definition changes, both have to change together, which is why this comment names the other one.
 *
 *  Returns null on an unknown day rather than 0, because 0 would render as "14/0 sets". */
async function prescribedSetsFor(day: string | null | undefined): Promise<number | null> {
  if (!day) return null;
  try {
    const { loadProgram } = await import('./program');
    const program = await loadProgram();
    const d = program.days[day as keyof typeof program.days];
    if (!d) return null;
    /* THIS COUNTS PRIMER SETS AND THE PAGE DOES NOT, deliberately, and the two must not be
     * reconciled by changing this function.
     *
     * On 2026-09-01 he ruled that jumps should not count toward the set total he reads: "5 set of 3
     * jumps does not wgiht the same or more than 3 sets of sauts or bench press". He is right, and
     * `totals` in GymClient.tsx now shows lifting and jumps separately.
     *
     * This column is a different thing. It is stamped once per session and NEVER recomputed, which
     * makes it the only stable completion denominator across 646 existing rows. Excluding primers
     * here would shrink the denominator for new sessions only, so every completion percentage on
     * /health would step upward on a change in definition rather than in behaviour, and nothing
     * would record that it had. A raw count of every prescribed logged set is the honest meaning of
     * the column name, so that is what it keeps.
     *
     * If a primer-excluding figure is ever wanted downstream, derive it from program.json at read
     * time. Do not redefine a stamped column. */
    let total = 0;
    for (const block of d.blocks) {
      for (const ex of block.exercises) {
        if (ex.log === false) continue;
        total += ex.sets || 1;
      }
    }
    return total || null;
  } catch {
    /* A session must never fail to record because the programme could not be read. The set write is
       the thing that matters; the denominator is a nicety. */
    return null;
  }
}

export interface SetInput {
  date: string;
  day?: string | null;
  dayTitle?: string | null;
  exerciseId: string;
  exerciseName?: string | null;
  setIdx: number;
  weight?: number | string | null;
  reps?: number | string | null;
  done?: boolean;
  swappedFrom?: string | null;
  loggedAt?: string;
  /** When he tapped it, on the phone's clock. Ranks two writes of one set; `loggedAt` says when the set was done. */
  tappedAt?: string | null;
  suggW?: number | string | null;
  suggR?: number | string | null;
  estimated?: boolean | null;
  /** WRITE ONLY INTO AN EMPTY ROW. Sent by the quick log, which picks the next free set from THIS
   *  device's state: a set logged on another device (or a stale tab) is not in that state, and without
   *  this flag the quick log's set 1 overwrote it (2026-12-03 adversary). Refused as a SetConflict. */
  ifEmpty?: boolean;
  /** THE LEAD LIFT WHOSE REST THIS SET WAS DONE IN, when he filled that rest himself at the rack.
   *
   *  Null on every prescribed set and on every set appended through the off-plan box. Set only by
   *  the "fill this rest" control, which answers the one complaint he has made six times in twelve
   *  days (gym_note #10, #28, #50, #52, #54, #55). It makes his improvisation DATA rather than
   *  prose: before this column the only record of the three pairings he ran on 2026-09-04 was four
   *  sentences typed into a free-text box, which an agent read three days later and turned into
   *  another redesign of the week.
   *
   *  It carries `off_plan` with it, because a partner he chose is by definition not what the day
   *  prescribed. The two are written together and cannot disagree. */
  fillFor?: string | null;
}

/* NO `rir`. The column was dropped from gym_set on 2026-08-27, his call, after holding null in 0 of
   569 rows for its entire life: it was declared in three interfaces, sent on every POST, written by
   the insert, carried by the upsert and selected back out again, and not one of those steps ever
   moved a value. Nothing read it either, so removing it changes no behaviour.

   The RIR GUIDE IS ALSO GONE, 2026-08-27, and the argument above for keeping it lost. It taught what
   reps-in-reserve means, which was defensible while something might one day log the number. Nothing
   ever will, he asked twice where it had gone, and on the second ask he said "cut it". A folded
   panel explaining a metric the app does not record is text with no job. */
export interface SetRow {
  weight: number | null;
  reps: number | null;
}

export interface SessionSets {
  date: string;
  sets: SetRow[];
}

/** Ensures a session row exists and bumps day_title. Ported from HealthOS db.mjs upsertSession.
 *
 *  `sets_prescribed` IS STAMPED HERE AND NEVER RECOMPUTED, added 2026-08-27 with the session log.
 *
 *  The history view prints "30/42 sets": logged against asked-for. The second number cannot be
 *  derived at read time. A day's prescription changed five times in August 2026, so rendering an
 *  older session against today's program.json would report a gap that did not exist on the day.
 *  `coalesce(gym_session.sets_prescribed, excluded.sets_prescribed)` on the conflict path means the
 *  first write of a session wins: edit program.json mid-session and the row keeps what the day asked
 *  for when it started.
 *
 *  The 33 rows that predate the column stay NULL and the log prints them with no denominator. See
 *  content/gym/migrate-sets-prescribed.mjs for why they are not backfilled. */
export async function upsertSession(opts: {
  date: string;
  day?: string | null;
  dayTitle?: string | null;
  setsPrescribed?: number | null;
}) {
  /* A NEW SESSION CLOSES ANY ABANDONED ONE, since 2026-10-18. Every reader already treats an open
     row past the live window as ended at its last activity (src/lib/gym/session-end.mts); this
     writes that down the next time he trains, so the table stops holding open rows at all. Only rows
     OUTSIDE the window, so a Free-tab set never closes the session he is in the middle of, and never
     the row this write is about. Stamped at the last activity, never now(). Same statement as the
     insert, one round trip. */
  await sql`
    with closed as (
      update gym_session s
         set status = 'finished', finished_at = ${CLOSE_AT}
       where s.finished_at is null
         and not (s.date = ${opts.date} and s.day is not distinct from ${opts.day ?? null})
         and ${LAST_ACTIVITY} <= now() - make_interval(hours => ${LIVE_HOURS})
      returning s.id
    )
    insert into gym_session (date, day, day_title, started_at, status, sets_prescribed)
    values (${opts.date}, ${opts.day ?? null}, ${opts.dayTitle ?? null}, now(), 'active',
            ${opts.setsPrescribed ?? null})
    on conflict (date, day) do update set
      day_title = coalesce(excluded.day_title, gym_session.day_title),
      sets_prescribed = coalesce(gym_session.sets_prescribed, excluded.sets_prescribed)
  `;
}

/** Upsert one set. Re-logging the same (date, exercise, set) updates in place, never duplicates.
 *  Direct port of HealthOS db.mjs upsertSet / the ON CONFLICT shape, same reasoning: only a real
 *  value change should look "dirty" to anything downstream that watches for changes. */
export async function upsertSet(s: SetInput) {
  /* A SESSION ROW ONLY FOR A SET HE DID, since 2026-09-27: reps typed, or the tick. It was created on
     every write, so tapping into a box on the OTHER tab and away (an empty blur, a stray weight)
     stamped a session for that day, and the rotation, which reads gym_session, moved as if he had
     trained it. Same definition of "did it" as PERFORMED below. */
  const performed = !!s.done || (num(s.reps) ?? 0) > 0;
  if (s.date && s.day !== undefined && performed) {
    await upsertSession({
      date: s.date,
      day: s.day,
      dayTitle: s.dayTitle,
      /* Read off the programme on the SERVER, never taken from the request body. The client already
         knows the number, and accepting it would let a stale tab or a replayed queued write stamp a
         prescription that no version of the file ever had. */
      setsPrescribed: await prescribedSetsFor(s.day),
    });
  }
  const rows = await sql`
    insert into gym_set (date, day, exercise_id, exercise_name, set_idx, weight, reps, done,
      swapped_from, logged_at, suggested_weight, suggested_reps, estimated, fill_for, off_plan, tapped_at)
    values (${s.date}, ${s.day ?? null}, ${s.exerciseId}, ${s.exerciseName ?? null}, ${s.setIdx},
      ${num(s.weight)}, ${num(s.reps)}, ${!!s.done}, ${s.swappedFrom ?? null},
      ${s.loggedAt ?? new Date().toISOString()}, ${num(s.suggW)}, ${num(s.suggR)},
      ${s.estimated == null ? null : !!s.estimated}, ${s.fillFor ?? null}, ${s.fillFor != null}, ${s.tappedAt ?? null})
    on conflict (date, exercise_id, set_idx) do update set
      exercise_name = excluded.exercise_name,
      day           = excluded.day,
      weight        = excluded.weight,
      reps          = excluded.reps,
      done          = excluded.done,
      swapped_from  = excluded.swapped_from,
      /* WHEN THE SET WAS DONE, not when it was last touched (2026-12-04). Correcting a typo on an
         earlier set restamped it as the newest, which flipped the card a slot shows after a reload and
         the rotation tie-break between two days of one date. A row already performed keeps its time;
         a row becoming performed now, or a planned (empty) row, takes the new one. */
      logged_at     = case when (gym_set.done = true or coalesce(gym_set.reps, 0) > 0)
                                and (excluded.done = true or coalesce(excluded.reps, 0) > 0)
                           then gym_set.logged_at else excluded.logged_at end,
      suggested_weight = coalesce(excluded.suggested_weight, gym_set.suggested_weight),
      suggested_reps   = coalesce(excluded.suggested_reps, gym_set.suggested_reps),
      /* A number he RETYPES on a note-filled row is his, not an estimate any more (2026-12-03 audit):
         coalesce kept the flag, so his corrected set stayed out of progression. */
      estimated     = case when excluded.estimated is not null then excluded.estimated
                           when gym_set.weight is distinct from excluded.weight
                             or gym_set.reps is distinct from excluded.reps then false
                           else gym_set.estimated end,
      /* NOT coalesce, unlike the two lines above it. Those keep an existing value because a later
         write that omits a suggestion must not erase the one recorded when the card was first read.
         This is the opposite case: he can change his mind about which partner is in a rest, so
         clearing it has to be expressible or a mistaken pick becomes permanent. Same call as done.
         (No backticks in this comment: it sits inside a template literal, and a stray one ends the
         query. That is exactly how this file failed to compile the first time.) */
      fill_for      = excluded.fill_for,
      off_plan      = excluded.off_plan,
      tapped_at     = coalesce(excluded.tapped_at, gym_set.tapped_at)
    where ((coalesce(gym_set.fill_for, '') = coalesce(excluded.fill_for, '')
            and coalesce(gym_set.off_plan, false) = coalesce(excluded.off_plan, false))
           or (gym_set.reps is null and gym_set.weight is null))
      and (${!!s.ifEmpty} = false or (gym_set.reps is null and gym_set.weight is null)
           /* a weight with no reps and no tick is not a set he did: his own first keystroke, its answer lost */
           or (coalesce(gym_set.reps, 0) = 0 and gym_set.done is not true)
           /* the same numbers again: a retried write whose first attempt landed, not an overwrite */
           or (gym_set.weight is not distinct from excluded.weight and gym_set.reps is not distinct from excluded.reps))
      /* THE LATEST TAP WINS, NOT THE LATEST ARRIVAL, since 2026-12-21. "60, no reps" sent on a bad signal could
         arrive after the "60 x 8" he typed next, or wait in another tab, and it went over it. A row from before the
         column is ranked by when it was logged. */
      and (excluded.tapped_at is null or excluded.tapped_at >= coalesce(gym_set.tapped_at, gym_set.logged_at, '-infinity'::timestamptz))
    returning set_idx
  `;
  /* THE ONE COLLISION THE TWO CLIENT FILTERS CANNOT SEE: a fill set landing on a key that already
     holds a prescribed (or differently-filled) set with numbers in it, or the reverse. Two devices on
     one date, or a stale tab. The WHERE clause above lets the upsert through only when the existing
     row is the same kind (an ordinary re-log) or empty (a placeholder nothing has typed into), so a
     row with his numbers in it under one card is never overwritten by another card. Zero rows back
     means it was refused, and the route turns that into a 409 the client does not retry. This is the
     same asymmetry appendOffPlanSet was built on: a duplicate he can see is a nuisance, a set silently
     overwritten is not recoverable.

     SAME KIND MEANS `off_plan` TOO, since 2026-09-27. The clause compared `fill_for` alone, and an
     off-plan set and a card set both have it null. So "Dead Bug" typed into the off-plan box on a day
     whose card had nothing logged was appended as set 1, and the card's own set 1 then passed the
     clause, overwrote his numbers and flipped `off_plan` to false: the off-plan set was gone and
     nothing said so. Comparing both columns makes that overwrite unrepresentable. */
  if (!rows.length) {
    /* What the row holds, so the client can show it instead of an empty box over a logged set
       (2026-12-03 adversary #9: a replayed write refused here left the box blank). */
    const held = await sql`
      select weight, reps, done from gym_set where date = ${s.date} and exercise_id = ${s.exerciseId} and set_idx = ${s.setIdx}
    `;
    const h = held[0] as { weight: number | null; reps: number | null; done: boolean | null } | undefined;
    throw new SetConflict(
      `${s.exerciseId} set ${s.setIdx} on ${s.date} already holds a set logged under a different card`,
      h ? { weight: h.weight == null ? null : Number(h.weight), reps: h.reps == null ? null : Number(h.reps), done: !!h.done } : null,
    );
  }
}

/** Thrown by upsertSet when a write would overwrite a set of a different kind. The route maps it to
 *  409 and the client drops the write rather than retrying it. */
export class SetConflict extends Error {
  constructor(message: string, readonly held: { weight: number | null; reps: number | null; done: boolean } | null = null) {
    super(message); this.name = 'SetConflict';
  }
}

/* AN OFF-PLAN SET IS APPENDED, AND THE SERVER DECIDES WHERE. Added 2026-08-28 for 10-gym P0-1.
 *
 * THE DEFECT. `logExtra` in GymClient derived the set index from `extraLog`, a piece of React state
 * that is never rehydrated: the hydrate effect reads /gym/api/session and writes only into `sets`.
 * So after a reload, or after the phone drops the tab, which is the documented reason the whole
 * queue-and-retry machinery exists, the counter restarted at 1. The write is an unconditional upsert
 * on `(date, exercise_id, set_idx)`, so the second set of the evening REPLACED the first. `write()`
 * returned true, the banner stayed clean, and the on-screen list showed one item because it had
 * restarted empty too.
 *
 * Worse without a reload at all: off-plan rows share that key space with PRESCRIBED rows, and
 * `loadExtraSuggestions` feeds the datalist every variant name in the catalogue, including exercises
 * prescribed that same day. Typing "Dead Bug" into the off-plan box on Tuesday wrote
 * `dead-bug, set_idx: 1` straight over the first prescribed dead-bug set.
 *
 * WHY IT MATTERS MORE THAN ITS SIZE. That box exists because of what he said walking out of the gym:
 * "there are no knee raises here, I'm going to do them and you're not going to see it." It is the
 * only record of substituted work, and it was the one write path on the surface that could destroy a
 * row it had already written.
 *
 * THE FIX IS THAT THE CLIENT NO LONGER NAMES AN INDEX IT CANNOT KNOW. One statement: the max for that
 * (date, exercise_id) plus one, computed inside the insert, so there is no read-then-write window and
 * no client state involved. Plain INSERT rather than upsert, because an off-plan set is a thing he
 * DID, and there is no edit affordance for one: appending is the only correct operation.
 *
 * `off_plan` is recorded so the two kinds are distinguishable in the table forever, which the audit
 * asked for and which costs one boolean. It deliberately does NOT go in a unique key: giving off-plan
 * rows a separate key space would let an off-plan set and a prescribed set share an index, and the
 * point here is that they never collide at all because the index is derived from what is already
 * there.
 *
 * IDEMPOTENT SINCE 2026-12-21, by the key of the tap that made it (`client_key`, content/gym/schema.sql).
 * Until then a send whose answer was lost on a bad signal was sent again and the set was there twice. The
 * same key twice is now one row and the second send is answered "ok".
 *
 * TRIED AGAIN ON AN INDEX RACE. A quick log sends a lift's sets at once, and two inserts running together
 * read the same max: one of them fails on (date, exercise_id, set_idx). It was a 500 and a "not saved"
 * banner over a set that only had to be asked again. At least one insert lands per round, so the bound is
 * the most sets one line can carry with room over.
 */
export async function appendOffPlanSet(s: {
  date: string; day: string | null; dayTitle: string | null;
  exerciseId: string; exerciseName: string | null;
  weight: number | null; reps: number | null;
  /** The phone's queue key, one per tap. Null from a caller that has none: a plain append. */
  clientKey?: string | null;
  /** When he logged it, on the phone's clock; the arrival time when absent. */
  loggedAt?: string;
}): Promise<void> {
  /* THE SESSION ROW, which this function never wrote. With the session row now created only by a
     performed set (upsertSet above), a session of nothing but off-plan work would have had none, and
     Finish would have been refused with "nothing logged". An off-plan set with reps is a set he did. */
  if (s.date && (num(s.reps) ?? 0) > 0) {
    await upsertSession({ date: s.date, day: s.day, dayTitle: s.dayTitle, setsPrescribed: await prescribedSetsFor(s.day) });
  }
  for (let attempt = 1; ; attempt++) {
    try {
      await sql`
        insert into gym_set (date, day, exercise_id, exercise_name, set_idx, weight, reps, done, logged_at, off_plan, client_key)
        select ${s.date}, ${s.day}, ${s.exerciseId}, ${s.exerciseName},
               coalesce(max(g.set_idx), 0) + 1, ${s.weight}, ${s.reps}, true,
               ${s.loggedAt ?? new Date().toISOString()}::timestamptz, true, ${s.clientKey ?? null}
          from gym_set g
         where g.date = ${s.date} and g.exercise_id = ${s.exerciseId}
        on conflict (client_key) do nothing
      `;
      return;
    } catch (e) {
      /* 23505 here is the index only: a repeated key is the `do nothing` above. */
      if ((e as { code?: unknown }).code !== '23505' || attempt >= 12) throw e;
      await new Promise((r) => setTimeout(r, 15 * attempt + Math.random() * 40));
    }
  }
}

/** TAKES BACK ONE EXTRA SET, since 2026-12-18. His note #106 on 12-11: "That add exercise at the end
 *  feature is shit how do i edit one that I added already that 36 24 is duplicated". An extra set could
 *  only ever be added. The client never knows the index (the server picks it, see above), so the set is
 *  named by what he sees: the lift and its numbers on that date. Identical rows are interchangeable, so
 *  the newest one goes. Only an off-plan row: a card's set is never touched here (a card row is never
 *  off_plan without a fill_for, see upsertSet). Returns how many rows went (0 or 1), so a retried delete cannot take a second one
 *  unless he asked twice: the client sends one request per tap, keyed by the tap. */
export async function deleteOffPlanSet(s: {
  date: string; exerciseId: string; weight: number | null; reps: number | null; fillFor: string | null;
  /** The row's own key, for a set added since 2026-12-21. */
  clientKey?: string | null;
}): Promise<number> {
  /* BY ITS KEY WHEN IT HAS ONE, since 2026-12-21: exactly that row, so a delete sent twice (the first answer
     lost) finds nothing the second time. By lift and numbers it took a second set that read the same. */
  if (s.clientKey) {
    const gone = await sql`delete from gym_set where client_key = ${s.clientKey} and off_plan returning id`;
    return gone.length;
  }
  /* `::real`, THE COLUMN'S OWN TYPE. Compared as numeric, a stored real 22.3 is 22.2999992 and matched
     nothing, so the set came back on reload (adversary, 2026-12-18; seen on Neon: real vs numeric false,
     real vs real true). `fill_for` as the list row carries it: an orphan fill (its lead on another tab)
     shows in the extras list too, and only that row may go. */
  const rows = await sql`
    delete from gym_set where id = (
      select id from gym_set
       where date = ${s.date} and exercise_id = ${s.exerciseId} and off_plan and fill_for is not distinct from ${s.fillFor}
         and weight is not distinct from ${s.weight}::real and reps is not distinct from ${s.reps}::real
       order by set_idx desc limit 1)
    returning id
  `;
  return rows.length;
}

/* A SET WITH REPS TYPED INTO IT HAPPENED, WHETHER OR NOT HE TAPPED THE CIRCLE. Added 2026-08-30.
 *
 * `done` is set by a SEPARATE tap on the circle at the end of the row, which also starts the rest
 * timer. Typing a weight and a rep count autosaves the row with whatever `done` currently is, so a
 * set he performed and typed but did not tick is written `done = false`. Every history read then
 * required `done = true`, so that work was invisible to the suggestion engine, the trend line, the
 * stall detector and "your last session".
 *
 * THIS IS NOT AN EDGE CASE. 66 of 646 rows in his log carry real reps with `done = false`, on
 * twelve separate dates, and 30 August alone has seven. His own words that sent me looking: "chekc
 * how i actually marked the events". On the lateral bound that day he did five sets of three and
 * ticked sets 2, 4 and 5; nobody performs set 2 and skips 1 and 3, so this is the gesture not
 * landing rather than a decision. A further 42 rows are `done = false` with NO reps, and those are
 * correctly false: they are empty boxes.
 *
 * WHY WIDEN THE READ INSTEAD OF FIXING THE WRITE OR BACKFILLING. Auto-ticking on keystroke would
 * fire the rest timer while he is still typing, and rewriting 66 rows of his training log to make a
 * query simpler is editing the record to fit the reader. The record is right. The question the
 * reads were asking was too narrow: they asked "did he tick it" when they meant "did he do it".
 *
 * One definition, in one place, used by all four reads, because the last time this table had two
 * definitions of "this exercise's history" the calf raise card offered 5 lb for a machine he works
 * at 210. `done` keeps its own meaning for the progress counter and the timer on the page.
 *
 * `sql.unsafe` because the neon HTTP tag treats every `${}` as a BOUND PARAMETER, so a plain string
 * spliced in would arrive as the literal text `'(done = true or ...)'` compared against nothing. The
 * name is alarming and the content is a compile-time constant with no input in it; the alternative
 * is writing this condition out four times, which is how one table came to have two definitions of
 * "this exercise's history" in the first place. */
const PERFORMED_SQL = '(done = true or (reps is not null and reps > 0))';
const PERFORMED = sql.unsafe(PERFORMED_SQL);

/* A HOME SET NEVER ANSWERS A QUESTION ABOUT THE GYM, since 2026-12-20. He does the home routines in the
 * evening of a gym day (src/lib/gym/home.ts), so the newest set of the date is a home one: today's gym
 * day stopped being today's, and "last session" named the push-ups instead of the session. home.test.ts
 * counts the uses. Every query that takes it aliases gym_set as g. */
const NOT_HOME = sql.unsafe(`(g.exercise_id not like 'hm-%')`);

/* ONE DEFINITION OF AN EXERCISE'S HISTORY, for everything progression reads: the suggestion, the
 * stall and deload window, and the trend line drawn from the same rows.
 *
 * Until 2026-09-27 there were two. `getLastSession` excluded `estimated` rows and
 * `getRecentSessions` did not, so the stall window and the sparkline ran through recalled numbers
 * the suggestion itself refused, and `recent[0]` was not always `last`. `estimated = true` means
 * recalled rather than typed at the rack (54 backfilled rows, see AGENTS.md), and progression must
 * never walk back to one. The date filter and the set filter are the same clause, so a date cannot
 * qualify on its measured sets and then bring its recalled ones along. Same `sql.unsafe` reasoning
 * as PERFORMED above: a compile-time constant with no input in it. */
const HISTORY = sql.unsafe(
  `(${PERFORMED_SQL} and reps is not null and reps > 0 and coalesce(estimated, false) = false)`,
);

/* WHAT HE DID, for the two strips that read a session back to him ("Last time", "instead"), since 2026-12-21.
 * They used HISTORY, which leaves out sets filled in from his notes: on 12-12 he typed 3 sets and noted 18,
 * and the strip named one lift of seven. Progression still reads HISTORY; these print the filled ones with
 * the log page's "~". */
const DID = sql.unsafe(`(${PERFORMED_SQL} and reps is not null and reps > 0)`);

/* SETS PROGRESSION MAY NOT BUILD ON, by gym_set id, since 2026-10-04: content/gym/excluded-sets.json says
 * which and why. Applied in getExerciseHistories only, so the log page and /health still show every row
 * he typed. See src/lib/gym/excluded-sets.ts. */
const EXCLUDED_SET_IDS = excludedSetIds(excludedSets);

/** The last `n` training dates (newest first) with their sets, for EVERY requested exercise at once.
 *
 *  ONE ROUND TRIP for the whole day. `/gym/api/plan` used to call a last-session read (two queries)
 *  and a recent-sessions read (one, then one more per date, in sequence) per exercise, which was
 *  about 110 queries per load of the page for rows it then fetched twice: `last` is `recent[0]`.
 *
 *  Each requested id is expanded to its equivalent ids first (src/lib/gym/equivalent-ids.ts, which
 *  reads files, not the database), and the pairs travel as two parallel arrays so one set can count
 *  toward two requested exercises that share an id. */
export async function getExerciseHistories(
  exerciseIds: string[],
  beforeDate: string,
  n: number,
  /** Filled with the newest date he did each lift by ANY row, note-filled ones included, for the gap
   *  check (2026-12-20 audit): a noted session at his typed weight is left out of the history above, and
   *  the card then said "back after 25 days" nine days after he did it. */
  seen?: Map<string, string>,
): Promise<Map<string, SessionSets[]>> {
  const out = new Map<string, SessionSets[]>();
  const uniq = [...new Set(exerciseIds)];
  if (!uniq.length) return out;
  const families = await Promise.all(uniq.map(async (id) => [id, await equivalentIds(id)] as const));
  const reqs: string[] = [];
  const members: string[] = [];
  for (const [id, ids] of families) {
    out.set(id, []);
    for (const m of ids) { reqs.push(id); members.push(m); }
  }
  const seenRead = seen ? sql`
    select f.req, max(g.date)::text as d
      from gym_set g
      join unnest(${reqs}::text[], ${members}::text[]) as f(req, member) on g.exercise_id = f.member
     where g.date < ${beforeDate} and ${PERFORMED} and g.reps is not null and g.reps > 0
       and not (g.id = any(${EXCLUDED_SET_IDS}::bigint[]))
     group by f.req` : null;
  const rows = (await sql`
    with fam as (
      select * from unnest(${reqs}::text[], ${members}::text[]) as f(req, member)
    ),
    measured as (
      select f.req, g.date, g.set_idx, g.exercise_id, g.weight, g.reps
        from gym_set g
        join fam f on g.exercise_id = f.member
       where g.date < ${beforeDate} and ${HISTORY}
         and not (g.id = any(${EXCLUDED_SET_IDS}::bigint[]))
    ),
    newest as (select req, max(date) as d from measured group by req),
    /* The heaviest weight of his newest TYPED session of each lift. */
    lastw as (
      select m.req, max(coalesce(m.weight, 0)) as w
        from measured m join newest nw on nw.req = m.req and m.date = nw.d group by m.req
    ),
    /* A SESSION FILLED FROM HIS NOTES COUNTS WHEN IT IS HIS LATEST AT ANOTHER WEIGHT, since 2026-12-03/04. Rows
       an agent wrote from a note carry estimated = true when the note lacked a number (filled from his
       latest weight and the plan's reps, his 2026-11-27 ruling). HISTORY hid them all, so his 11-26 and
       11-27 RDL (70, then 80) never reached the card and it asked 62.5 on 12-03. They count only when
       NEWER than every measured session of the lift, within six weeks, and at a DIFFERENT top weight from
       his newest typed session: the weight (and that he trained it) is what such a row tells the card.
       WHY NOT AT THE SAME WEIGHT (2026-12-04, two adversary passes). At the same weight a noted row says nothing
       but its reps, and those are the plan's: "did tricep pushdown x3" came in as 32.9 x 10 over his typed
       32.9 x 9 and the card asked 11. Capping the reps instead made it worse: a capped copy of his typed
       session is a third identical session, which the stall rule reads as "stalled 3 sessions, deload",
       on a session he never typed. Lighter stays in: the farmer carry at 20 kg a week ago is why the
       card does not say "back after 66 days" (all 36 cards simulated: only the pushdown moves). */
    noted_raw as (
      select f.req, g.date, g.set_idx, g.exercise_id, g.weight, g.reps,
             max(coalesce(g.weight, 0)) over (partition by f.req, g.date) as top, lw.w as typed_w
        from gym_set g
        join fam f on g.exercise_id = f.member
        left join newest nw on nw.req = f.req
        left join lastw lw on lw.req = f.req
       where g.date < ${beforeDate} and g.date >= to_char(${beforeDate}::date - 42, 'YYYY-MM-DD')
         and coalesce(g.estimated, false) = true and ${PERFORMED} and g.reps is not null and g.reps > 0
         and (nw.d is null or g.date > nw.d)
         and not (g.id = any(${EXCLUDED_SET_IDS}::bigint[]))
    ),
    /* ONE noted session at most, the newest: three note-filled days at one weight carry the plan's reps
       three times, which the stall rule reads as "stalled 3 sessions, deload" (12-04 adversary). */
    noted as (
      select req, date, set_idx, exercise_id, weight, reps from noted_raw n
       where (typed_w is null or top <> typed_w)
         and date = (select max(date) from noted_raw n2 where n2.req = n.req and (n2.typed_w is null or n2.top <> n2.typed_w))
    ),
    hist as (select * from measured union all select * from noted),
    ranked as (
      select req, date, dense_rank() over (partition by req order by date desc) as rk
        from (select distinct req, date from hist) d
    )
    select h.req, h.date, h.weight, h.reps
      from hist h
      join ranked r on r.req = h.req and r.date = h.date
     where r.rk <= ${n}
     order by h.req, h.date desc, h.set_idx asc, h.exercise_id asc
  `) as unknown as { req: string; date: string; weight: number | null; reps: number | null }[];
  for (const r of rows) {
    const list = out.get(r.req);
    if (!list) continue;
    let cur = list[list.length - 1];
    if (!cur || cur.date !== r.date) { cur = { date: r.date, sets: [] }; list.push(cur); }
    cur.sets.push({ weight: r.weight, reps: r.reps });
  }
  if (seen && seenRead) {
    for (const r of (await seenRead) as unknown as { req: string; d: string }[]) seen.set(r.req, String(r.d).slice(0, 10));
  }
  return out;
}

/* TWO WAYS TO END A SESSION, added 2026-08-16.
 *
 * There was one, and the note box got this the same evening: "Didn't have that much time so can we
 * just restart from here next session whats the best approach". He had done two sets of back squat
 * out of a Lower A day holding eight exercises, pressed Finish because that is the only button, and
 * the rotation in cycle.ts duly advanced him to Upper A. The programme is a rotation rather than a
 * calendar, so the day he barely started was simply gone.
 *
 * `cutshort` records what actually happened, and `computeNextUp` re-offers the same day rather than
 * moving on. Nothing is lost and nothing has to be remembered: he does not have to work out that
 * pressing Finish costs him the day, and he does not have to hunt for a way to repeat it. */
/** Returns how many session rows it changed. Zero means there was no session for that date and day
 *  (nothing performed was logged under it), and the route answers 409 rather than "ok": the page
 *  printed "Session saved." over an update that touched nothing. */
export async function finishSession(opts: { date: string; day?: string | null; status?: 'finished' | 'cutshort' }): Promise<{ updated: number; status: string | null }> {
  const status = opts.status === 'cutshort' ? 'cutshort' : 'finished';
  /* NOT now() WHEN HE LEFT HOURS AGO, since 2026-10-18. A Finish pressed the evening after a morning
     session (same date, so the same tab) stamped a nine-hour session. Inside the live window this is
     now(), as before; outside it, the last activity. See src/lib/gym/session-end.mts. */
  /* A REPEAT FINISH CHANGES NOTHING, since 2026-12-04. The update had no guard, so a second Finish
     (another device, a queued replay whose first answer was lost) re-stamped finished_at: a session
     ended at 10:00 read as four hours long after a press at 14:00, and a "Ran out of time" became
     "finished", which moves the rotation on. The first ending stands unless a set was logged after
     it, which is a session he came back to and is ending again.
     `is not distinct from`: `= null` never matches, so a session with no day could not be finished. */
  const rows = await sql`
    update gym_session s
       set status = case when ${ALREADY_ENDED} then s.status else ${status} end,
           finished_at = case when ${ALREADY_ENDED} then s.finished_at else ${FINISH_STAMP} end
    where s.date = ${opts.date} and s.day is not distinct from ${opts.day ?? null}
    returning s.id, s.status
  `;
  /* The status the row HOLDS after the update, which is the first ending when this was a repeat. */
  return { updated: rows.length, status: rows.length ? String((rows[0] as { status: unknown }).status) : null };
}

/** A date's logged sets (with done + suggestion) to rehydrate an in-progress session on another device.
 *
 *  `exercise_name` and `off_plan` were added 2026-08-28 so the OFF-PLAN LIST can be rehydrated too.
 *  It could not be before: the client's `extraLog` state started empty on every load and nothing
 *  refilled it, so after a reload the box showed nothing while the rows sat in this table. That
 *  emptiness was also half of P0-1, because the same state was being counted to pick a set index. The
 *  index moved to the server; this is what stops the LIST lying about what he logged. */
export async function getSessionForHydrate(date: string) {
  return sql`
    select exercise_id, exercise_name, set_idx, weight, reps, done,
           swapped_from, coalesce(off_plan, false) as off_plan, fill_for, day, logged_at, client_key
    from gym_set where date = ${date} order by exercise_id, set_idx
  `;
}

/** THE DAYS OF THIS DATE THAT ARE ALREADY FINISHED, and how each ended, since 2026-12-21. The page kept that
 *  in memory only, so a reload after Finish offered Finish again over a session already saved. A day he went
 *  back to (a set logged after its ending) is open again: the same test `finishSession` uses. Only an ending
 *  HE pressed: one written by the next session over a day he left open is stamped at its last set exactly
 *  (`upsertSession`), and the page would claim a "Session saved" he never asked for. */
export async function getEndedDays(date: string): Promise<{ day: string; status: string | null }[]> {
  const rows = await sql`
    select s.day, s.status from gym_session s
     where s.date = ${date} and s.day is not null and ${ALREADY_ENDED} and s.finished_at is distinct from ${LAST_ACTIVITY}
  `;
  return rows as unknown as { day: string; status: string | null }[];
}

/** WHAT HE HAS ACTUALLY LOADED, EVER, per exercise id: how many sets, and the weight he used most.
 *
 *  Orders the fill-a-rest list. A partner he has history on is one the card can put a number
 *  against; anything else he has to judge cold, standing up, mid-rest. `gym-catalogue.mjs --fill`
 *  ordered by muscle coverage instead, which is a fact about the programme rather than about him,
 *  and it buried his own repeated pairing at rank 40 of 43.
 *
 *  ONE ROUND TRIP for every id at once, and `mode()` rather than `max`: the working weight is the
 *  one he used MOST across the set, so a heavy top single does not become "what you were doing".
 *  Same definition as `workingWeight` in progression.ts, computed in Postgres because this asks it
 *  of the whole table, including the tie-break: `mode()` returns the first value in its sort order,
 *  so `order by weight desc` breaks a tie toward the heavier weight, as workingWeight does. Counting
 *  round trips rather than work is the billing rule in AGENTS.md. */
/** `bound` names the lifts whose numbers belong to one gym (machines, cables, Smith; see
 *  historyTravels in ladder.ts): for those only sets from `since` on count, so the swap list never
 *  says "you have done 12 sets at 45 kg" about a Calgary machine. Same rule as the plan route. */
export async function getLoggedHistory(bound: (id: string) => boolean = () => false, since = '1970-01-01'): Promise<Map<string, { sets: number; weight: number | null }>> {
  const rows = await sql`
    select exercise_id, here,
           count(*)::int as sets,
           mode() within group (order by weight desc) filter (where weight is not null) as weight
      from (select exercise_id, weight, date >= ${since} as here
              from gym_set
             where ${PERFORMED} and reps is not null and reps > 0) g
     group by exercise_id, here
  `;
  const out = new Map<string, { sets: number; weight: number | null }>();
  const all = new Map<string, { sets: number; weight: number | null; hereSets: number; hereWeight: number | null; anyWeight: number | null }>();
  for (const r of rows as unknown as { exercise_id: string; here: boolean; sets: number; weight: number | null }[]) {
    const cur = all.get(r.exercise_id) ?? { sets: 0, weight: null, hereSets: 0, hereWeight: null, anyWeight: null };
    const w = r.weight == null ? null : Number(r.weight);
    cur.sets += r.sets;
    if (r.here) { cur.hereSets += r.sets; cur.hereWeight = w; } else if (cur.anyWeight == null) cur.anyWeight = w;
    all.set(r.exercise_id, cur);
  }
  for (const [id, c] of all) {
    if (bound(id)) { if (c.hereSets) out.set(id, { sets: c.hereSets, weight: c.hereWeight }); continue; }
    /* Travelling lifts: all sets count; the weight is the newer period's when there is one. */
    out.set(id, { sets: c.sets, weight: c.hereWeight ?? c.anyWeight });
  }
  return out;
}

/* `getSessionDay` WAS HERE and is gone, 2026-09-27: the session route returned its answer and the
 * page never read it. */

/** THE SESSION A PAGE LOAD BELONGS TO, when that is not today's date. Added 2026-09-27 for a session
 *  that crosses midnight.
 *
 *  The page stamped every write with `today()` read on each render, so a session begun at 23:40 wrote
 *  its first sets under one date and its last under the next: two half sessions, and the rotation
 *  counted both. The page now fixes the date once per load. This decides which date that is.
 *
 *  THE BOUNDARY. Yesterday's session is carried into today only when all three hold:
 *   - its row is still open (`status = 'active'`, no `finished_at`), so Finish and Ran out of time
 *     both end it;
 *   - today has no session row of its own, so a session he has already started today wins;
 *   - something happened on it within the last three hours: its latest set, or its start if no set
 *     carries a time.
 *  The third clause is the one that matters, because an open row alone means little: five sessions
 *  in the table were never finished (2026-09-10 to 2026-09-23) and stay 'active' forever. Three hours
 *  is longer than any gap between two sets of one session in his log (his longest session with sets,
 *  2026-09-21, ran 3 h 40 min from first write to Finish, with no gap between sets near three hours)
 *  and shorter than the gap between an evening session and a morning one. So a reload at 00:30
 *  during a session that began at 23:40 keeps the 23:40 date, and opening the page the next evening
 *  starts a new session. */
export async function getCarriedSession(today: string): Promise<{ date: string; day: string | null } | null> {
  /* "STILL OPEN" IS THE SHARED RULE (session-end.mts), since 2026-10-18, rather than `status =
     'active' and finished_at is null`, which an abandoned row satisfied forever. The three-hour
     clause below is stricter than the six-hour live window, so the answer is unchanged today; the
     point is that no reader carries its own definition of open. */
  const rows = await sql`
    select s.date, s.day
      from gym_session s
     where ${SESSION_OPEN}
       and s.date::date = ${today}::date - 1
       and not exists (select 1 from gym_session t where t.date = ${today})
       and greatest(
             s.started_at,
             (select max(g.logged_at) from gym_set g where g.date = s.date and g.day is not distinct from s.day)
           ) > now() - interval '3 hours'
     order by s.started_at desc nulls last
     limit 1
  `;
  const r = rows[0] as { date: string; day: string | null } | undefined;
  return r ? { date: r.date, day: r.day } : null;
}

/** EVERYTHING THE ROTATION NEEDS, IN ONE ROUND TRIP. Was three queries in a row (the last rotation
 *  row, then the watch dates after it, then today's session), which the hub and /gym both waited on.
 *
 *  `last`: the most recent logged session whose day is one of `keys` and that holds real work.
 *  `todayDay`: the day already recorded against `today`, if any.
 *  `watchDates`: lifting sessions the watch saw after `last`, before today, on dates the app has no
 *  session for, and not on an ISO weekday in `excludedIsodow` (see cycle.ts for where that comes
 *  from). `date` is the local Calgary date text on both tables. */
export async function getRotationState(
  keys: string[],
  today: string,
  excludedIsodow: number[],
  /** No watch date before this counts as a rotation step: the day the current rotation began. A
   *  rotation with nothing logged under its keys yet would otherwise count every watch lift ever. */
  since: string = '1970-01-01',
): Promise<{
  last: { date: string; day: string | null; status: string | null } | null;
  /** Each of `keys` once, the most recently done first, under the same test of real work as `last`. */
  doneOrder: string[];
  todayDay: string | null;
  watchDates: string[];
}> {
  /* THREE READS NARROWED, 2026-09-27, all for one defect: a session row with no work of its own
     moved the rotation. Rows like that exist (a stray blur on the other tab created one until the
     same date; see upsertSet), and a date can hold a session of each day.

     `last` requires performed sets under the SAME day, not merely on the same date: a real session A
     and a stray session B on one date made B the last session and offered A again.
     And PRESCRIBED sets, since 2026-10-10: an off-plan set typed into the box under Lower 1's tab
     stamped Lower 1 done, so rows and pulldowns before the pool skipped the squat day. His worry,
     the same day, was that a free log would pull him off the programme; the programme now waits
     for the session itself, whatever else he logs.
     `today_day` is the day whose latest performed set is newest, not the first key alphabetically,
     and a row with no performed set is not today's session at all.
     The watch dates skip a date only when the app logged performed work on it, not when any session
     row exists there. */
  const rows = await sql`
    with last as (
      select s.date, s.day, ${SESSION_STATUS} as status from gym_session s
      where s.day = any(${keys})
        and exists (select 1 from gym_set g where g.date = s.date and g.day = s.day and ${PERFORMED} and g.reps is not null and g.reps > 0
                      and coalesce(g.off_plan, false) = false)
      /* Two days trained on one date: the one with the newest set is the last (2026-12-04 audit D9;
         with date alone the pick between them was arbitrary). */
      order by s.date desc,
        (select max(g.logged_at) from gym_set g where g.date = s.date and g.day = s.day
            and coalesce(g.off_plan, false) = false and coalesce(g.estimated, false) = false) desc nulls last
      limit 1
    )
    select
      (select row_to_json(l) from last l) as last,
      coalesce((
        select array_agg(d.day order by d.date desc, d.newest desc nulls last) from (
          select distinct on (s.day) s.day, s.date,
            (select max(g.logged_at) from gym_set g where g.date = s.date and g.day = s.day
                and coalesce(g.off_plan, false) = false and coalesce(g.estimated, false) = false) as newest
          from gym_session s
          where s.day = any(${keys})
            and exists (select 1 from gym_set g where g.date = s.date and g.day = s.day and ${PERFORMED} and g.reps is not null and g.reps > 0
                          and coalesce(g.off_plan, false) = false)
          order by s.day, s.date desc
        ) d
      ), '{}') as done_order,
      (select t.day from gym_session t
        where t.date = ${today}
          and exists (select 1 from gym_set g where g.date = t.date and g.day = t.day and ${PERFORMED} and ${NOT_HOME})
        order by (select max(g.logged_at) from gym_set g where g.date = t.date and g.day = t.day and ${PERFORMED} and ${NOT_HOME}) desc nulls last, t.day
        limit 1) as today_day,
      coalesce((
        select array_agg(x.date order by x.date) from (
          select distinct w.date from health_watch_session w
          where w.kind = 'strength'
            and w.date > coalesce((select l.date from last l), '1970-01-01')
            and w.date >= ${since}
            and w.date < ${today}
            and not (extract(isodow from w.date::date)::int = any(${excludedIsodow}::int[]))
            and not exists (select 1 from gym_set g where g.date = w.date and ${PERFORMED})
        ) x
      ), '{}') as watch_dates
  `;
  const r = rows[0] as
    | { last: { date: string; day: string | null; status: string | null } | null; done_order: string[] | null; today_day: string | null; watch_dates: string[] | null }
    | undefined;
  return {
    last: r?.last ?? null,
    doneOrder: r?.done_order ?? [],
    todayDay: r?.today_day ?? null,
    watchDates: r?.watch_dates ?? [],
  };
}

/** WHAT HE DID LAST TIME, for the top of the page. Added 2026-09-06 on his words: "I don't
 *  understand the point of having session a, session b, session c if I don't even know what I did
 *  last session."
 *
 *  Until today nothing above the first exercise said which session he did last or when. The only
 *  record was a table BELOW the finish button, showing dashes for every duration and three retired
 *  session names. This returns the most recent session with real logged work, and for each exercise
 *  in it the heaviest set (and the reps at that weight), in the order he first logged them. One
 *  round trip, no derived claims, nothing typed. */
export interface LastSessionSummary {
  date: string;
  day: string | null;
  /** The title stamped on the session row when it ran. The page names a session from the live
   *  programme by its key; a key the programme no longer has (Session A and B, retired 2026-10-04)
   *  falls back to this, so the strip names the day he actually did. */
  title: string | null;
  /** `est`: the set shown was filled in from a note, not typed. */
  lifts: { id: string; name: string; weight: number | null; reps: number | null; est: boolean }[];
}
export async function getLastSessionSummary(): Promise<LastSessionSummary | null> {
  /* ONE ROUND TRIP. The session row and its sets used to be two queries in a row.

     THE SESSION IS THE ONE HOLDING THE LATEST SET, since 2026-09-27. It took the newest date and then
     `limit 1` of whatever session rows that date had, in no order, and joined every set on the date
     whatever its day: two sessions on one date printed one day's name over both days' lifts. The
     head is now the newest performed set (date, then logged_at) and its own day, and only that day's
     sets are read. DID is the filter since 2026-12-21 (HISTORY before): see its comment. */
  const rows = await sql`
    with head as (
      select date, day from gym_set g
       where ${DID} and ${NOT_HOME}
       order by date desc, logged_at desc nulls last, id desc
       limit 1
    )
    select h.date as s_date, h.day as s_day,
           (select s.day_title from gym_session s where s.date = h.date and s.day is not distinct from h.day limit 1) as s_title,
           g.exercise_id, g.exercise_name, g.weight, g.reps, coalesce(g.estimated, false) as est
      from head h
      join gym_set g on g.date = h.date and g.day is not distinct from h.day
     where ${DID} and ${NOT_HOME}
     order by (g.logged_at is null) asc, g.logged_at asc, g.id asc
  `;
  const all = rows as unknown as { s_date: string; s_day: string | null; s_title: string | null; exercise_id: string; exercise_name: string | null; weight: number | null; reps: number | null; est: boolean }[];
  const head = all[0];
  if (!head) return null;
  const byId = new Map<string, LastSessionSummary['lifts'][number]>();
  for (const r of all) {
    const cur = byId.get(r.exercise_id);
    const w = r.weight == null ? null : Number(r.weight);
    const reps = r.reps == null ? null : Number(r.reps);
    if (!cur) { byId.set(r.exercise_id, { id: r.exercise_id, name: r.exercise_name ?? r.exercise_id, weight: w, reps, est: r.est }); continue; }
    /* Heaviest set wins; at equal weight, the most reps. A bodyweight lift (weight null) keeps its
       best rep count. */
    const heavier = (w ?? -1) > (cur.weight ?? -1);
    const sameWeightMoreReps = (w ?? -1) === (cur.weight ?? -1) && (reps ?? 0) > (cur.reps ?? 0);
    if (heavier || sameWeightMoreReps) { cur.weight = w; cur.reps = reps; cur.est = r.est; }
  }
  return { date: head.s_date, day: head.s_day, title: head.s_title ?? null, lifts: [...byId.values()] };
}

/** WHAT HE DID INSTEAD, LAST TIME ON EACH DAY. Added 2026-12-03 on his words: "for when the next
 *  session hits, kind of something analyzing what i end up doing and if the next session needs
 *  adjusting". The gym decides what is free, not the plan: on 12-03 the glute machines were taken and
 *  he did a barbell row with a goblet squat and a standing press with a sumo squat. So when a day
 *  comes round again, the page shows what he did off the card the last time he trained THAT day, and
 *  one tap puts it in the quick-log box to log again or edit.
 *
 *  Per day key: the newest date he trained it, and every lift from that date that was off the card
 *  (`off_plan`), a swap (`swapped_from`) or a partner he chose (`fill_for`). Heaviest set each, with
 *  the set count. DID since 2026-12-21: what he noted counts as done, marked `est`. */
export interface DayExtra {
  id: string; name: string; weight: number | null; reps: number | null; sets: number; est: boolean;
  /** Every set, in the order he did them: what "Same again" rebuilds (sameAgainText in quick-log.mts). */
  all: { weight: number | null; reps: number | null }[];
}
export async function getLastDayExtras(): Promise<Record<string, { date: string; lifts: DayExtra[] }>> {
  const rows = await sql`
    with last_day as (
      select day, max(date) as date from gym_set where ${DID} and day is not null group by day
    )
    select l.day, l.date, g.exercise_id, g.exercise_name, g.weight, g.reps, coalesce(g.estimated, false) as est
      from last_day l
      join gym_set g on g.day = l.day and g.date = l.date
     where ${DID} and (g.off_plan or g.swapped_from is not null or g.fill_for is not null)
     order by l.day, (g.logged_at is null) asc, g.logged_at asc, g.id asc
  `;
  const out: Record<string, { date: string; lifts: DayExtra[] }> = {};
  for (const r of rows as unknown as { day: string; date: string; exercise_id: string; exercise_name: string | null; weight: number | null; reps: number | null; est: boolean }[]) {
    const d = (out[r.day] ??= { date: String(r.date), lifts: [] });
    const w = r.weight == null ? null : Number(r.weight);
    const reps = r.reps == null ? null : Number(r.reps);
    const cur = d.lifts.find((x) => x.id === r.exercise_id);
    if (!cur) { d.lifts.push({ id: r.exercise_id, name: r.exercise_name ?? r.exercise_id, weight: w, reps, sets: 1, est: r.est, all: [{ weight: w, reps }] }); continue; }
    cur.sets++;
    cur.all.push({ weight: w, reps });
    if ((w ?? -1) > (cur.weight ?? -1) || ((w ?? -1) === (cur.weight ?? -1) && (reps ?? 0) > (cur.reps ?? 0))) { cur.weight = w; cur.reps = reps; cur.est = r.est; }
  }
  return out;
}

/* `getTrainingDates` was here and is GONE, 2026-08-26. It existed to power a consecutive-day streak
 * counted off this table alone, which was one of two streaks in the app. The survivor is
 * `getTrainingStreak` in ./week.ts, which runs the same distinct-date query against `gym_set` AND
 * the watch's own sessions in one pass, so a helper that sees only half the evidence has no callers
 * and should not get new ones. */

/** A note written at the end of a session. Added 2026-08-16, at his request: "maybe a note place in
 *  the end for when I find something that I wanna write it down or tell you."
 *
 *  Deliberately append-only and with no upsert key. A set is a measurement and re-typing it should
 *  correct it in place; a note is a thing he said at a moment, and two notes on one evening are two
 *  notes, not a correction. Same reasoning as the kitchen's cook_log.
 *
 *  `handled` is the half that makes this worth building. The kitchen learned on 2026-08-02 that a
 *  captured question nobody answers is WORSE than no capture at all, because it teaches him the box
 *  does nothing. Unhandled notes are what an agent reads at the start of a session.
 *
 *  `exerciseId` AND `kind` ARE BOTH OPTIONAL AND BOTH DEFAULT TO NULL, added 2026-08-31. Null means
 *  he did not say, never a guess. The end-of-session box sends neither and is unchanged; the
 *  per-exercise control on the card sends both, and the exercise costs no tap because the card
 *  already knows which one it is. Full reasoning in content/gym/schema.sql and
 *  src/lib/gym/note-kinds.ts.
 *
 *  `asNoteKind` rather than a cast: an unrecognised kind from a stale tab writes null and the note
 *  still lands. A note refused because this build did not know a word is a note gone from the
 *  world, which is the same call the "text is not cleared unless the write landed" rule makes on the
 *  client. */
export async function addNote(opts: {
  date: string;
  day?: string | null;
  dayTitle?: string | null;
  body: string;
  exerciseId?: string | null;
  kind?: unknown;
  /** The draft's key: the same draft sent again (a lost answer, a second Save) is the same row. */
  clientKey?: string | null;
}) {
  /* A DRAFT SENT AGAIN WITH MORE IN IT REPLACES ITSELF (2026-12-21); the page gives a new key to anything that
     does not start with what was sent before, so nothing he wrote is ever replaced by something else. The
     time stays the first one. A note already acted on stays acted on, unless its words changed. */
  await sql`
    insert into gym_note (date, day, day_title, body, exercise_id, kind, client_key)
    values (${opts.date}, ${opts.day ?? null}, ${opts.dayTitle ?? null}, ${opts.body},
            ${opts.exerciseId ?? null}, ${asNoteKind(opts.kind)}, ${opts.clientKey ?? null})
    on conflict (client_key) do update set
      body        = excluded.body,
      exercise_id = excluded.exercise_id,
      kind        = coalesce(excluded.kind, gym_note.kind),
      handled     = gym_note.handled and gym_note.body = excluded.body
      /* ONLY EVER THE SAME WORDS OR MORE. An older send of the same draft that arrives late changes nothing. */
      where starts_with(excluded.body, gym_note.body)
  `;
}

export interface NoteRow {
  id: number;
  date: string;
  day: string | null;
  day_title: string | null;
  body: string;
  handled: boolean;
  created_at: string;
  /** The exercise the note was written from, or null for one written at the end of the session. */
  exercise_id: string | null;
  /** See src/lib/gym/note-kinds.ts. Null means he did not say, never a guessed category. */
  kind: NoteKind | null;
}

/** Newest first. `onlyUnhandled` is the agent's view: what has he told me that I have not acted on. */
/** How many notes exist in total, and how many are unhandled, independent of any display cap.
 *
 *  `getNotes` caps at 20 rows and the page printed `notes.length` as if it were the total. At 18
 *  notes that was correct by luck. At 21 the count would have silently understated it, and worse,
 *  an old UNHANDLED note would have scrolled out of the window and out of the "not acted on" count
 *  with nothing on screen to say so, in the one feature whose whole promise is that a captured
 *  question does not get lost. Finding 37 of the 2026-08-27 audit. */
export async function countNotes(): Promise<{ total: number; unhandled: number }> {
  const rows = await sql`
    select count(*)::int as total,
           count(*) filter (where handled = false)::int as unhandled
    from gym_note
  `;
  const r = rows[0] as { total: number; unhandled: number };
  return { total: Number(r.total), unhandled: Number(r.unhandled) };
}

export async function getNotes(opts: { limit?: number; onlyUnhandled?: boolean } = {}): Promise<NoteRow[]> {
  const limit = opts.limit ?? 20;
  const rows = opts.onlyUnhandled
    ? await sql`select * from gym_note where handled = false order by created_at desc limit ${limit}`
    : await sql`select * from gym_note order by created_at desc limit ${limit}`;
  return rows as unknown as NoteRow[];
}

/* THE SWIM BASELINE moved to src/lib/swim/db.ts on 2026-08-26 with the rest of swim. The TABLE is
 * still gym_swim_baseline: renaming a live table to tidy a prefix would need a migration on the
 * store holding the only copy of his calibration number. See content/swim/baseline.sql. */

