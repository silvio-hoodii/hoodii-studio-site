import 'server-only';
import { neon, neonConfig } from '@neondatabase/serverless';
import { asNoteKind } from './note-kinds';
import { alreadyEndedSql, finishStampSql, isOpenSql, lastActivitySql, LIVE_HOURS } from './session-end.mts';
import type { Turn } from './next.mts';
import type { Adjust } from './plan.mts';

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

/* The browser test (scripts/probe-gym.mjs) runs the page on a made-up database on this computer: the same screen every
 * time, whatever he trained today, and no way to reach his real log. Only an address on this machine is taken. */
const PRETEND = process.env.GYM_SQL_ENDPOINT;
if (PRETEND?.startsWith('http://127.0.0.1:')) neonConfig.fetchEndpoint = PRETEND;

export const sql = neon(DATABASE_URL);

/* WHEN A SESSION ENDED, read through src/lib/gym/session-end.mts and nowhere else. Compile-time
   constants with no input in them, so `sql.unsafe` (same reasoning as PERFORMED below). `s` is the
   gym_session alias every query here uses. */
const LAST_ACTIVITY = sql.unsafe(lastActivitySql('s'));
const CLOSE_AT = LAST_ACTIVITY;
const SESSION_OPEN = sql.unsafe(isOpenSql('s'));
const FINISH_STAMP = sql.unsafe(finishStampSql('s', 'press.at'));
const ALREADY_ENDED = sql.unsafe(alreadyEndedSql('s'));

const num = (v: unknown): number | null => (v === '' || v === null || v === undefined ? null : Number(v));

/** Sets the programme asks for on a given day, right now, counting every logged exercise in every
 *  block including partners and the primer.
 *
 *  Returns null on an unknown day rather than 0, because 0 would render as "14/0 sets". */
async function prescribedSetsFor(day: string | null | undefined): Promise<number | null> {
  if (!day) return null;
  try {
    const { loadProgram } = await import('./program');
    const program = await loadProgram();
    const d = program.days[day as keyof typeof program.days];
    if (!d) return null;
    let total = 0;
    for (const block of d.blocks) {
      for (const ex of block.exercises) {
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
  /** THE PAGE SHOWED THIS SET EMPTY UNTIL THIS MOMENT, and he started on it then. A row somebody else filled before that is
   *  refused (SetConflict): a tab opened before the workout wrote 80 x 7 over his 85 x 8. A row filled since is this
   *  phone's own first try, whose answer was lost, so his correction goes through. */
  ifEmptyAt?: string | null;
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
 *  The 33 rows that predate the column stay NULL. */
export async function upsertSession(opts: {
  date: string;
  day?: string | null;
  dayTitle?: string | null;
  setsPrescribed?: number | null;
  /** When the set that opens it was done; the arrival time when absent. */
  at?: string;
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
    values (${opts.date}, ${opts.day ?? null}, ${opts.dayTitle ?? null}, coalesce(${opts.at ?? null}::timestamptz, now()), 'active',
            ${opts.setsPrescribed ?? null})
    on conflict (date, day) do update set
      day_title = coalesce(excluded.day_title, gym_session.day_title),
      started_at = least(gym_session.started_at, excluded.started_at),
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
      at: s.loggedAt,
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
      and (${s.ifEmptyAt ?? null}::timestamptz is null
           or (coalesce(gym_set.reps, 0) = 0 and gym_set.done is not true)
           or (gym_set.weight is not distinct from excluded.weight and gym_set.reps is not distinct from excluded.reps)
           or coalesce(gym_set.tapped_at, gym_set.logged_at) >= ${s.ifEmptyAt ?? null}::timestamptz)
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
 * THE DEFECT. `logExtra` in the old page derived the set index from `extraLog`, a piece of React state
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
    await upsertSession({ date: s.date, day: s.day, dayTitle: s.dayTitle, setsPrescribed: await prescribedSetsFor(s.day), at: s.loggedAt });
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

/* A SET WITH REPS HAPPENED, ticked or not (2026-08-30: 66 of his sets carried reps and no tick). One definition for
 * every read. `sql.unsafe` because the driver binds every ${} as a value; this is a constant with no input in it. */
const PERFORMED = sql.unsafe('(done = true or (reps is not null and reps > 0))');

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
export async function finishSession(opts: { date: string; day?: string | null; status?: 'finished' | 'cutshort'; /** On the phone's clock, like `logged_at` of its sets. */ pressedAt?: string }): Promise<{ updated: number; status: string | null }> {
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
  /* WHEN HE PRESSED IT, NOT WHEN IT ARRIVED, since 2027-01-01. A Finish slow on a bad signal landed after a set he did
     next, and the workout read as ended over it. `greatest`: an old Finish sent again never moves a later ending back. */
  const rows = await sql`
    with press as (select coalesce(${opts.pressedAt ?? null}::timestamptz, now()) as at)
    update gym_session s
       set status = case when ${ALREADY_ENDED} then s.status else ${status} end,
           finished_at = case when ${ALREADY_ENDED} then s.finished_at else greatest(s.finished_at, ${FINISH_STAMP}) end
      from press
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
           swapped_from, day, coalesce(tapped_at, logged_at) as at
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

/** Since when he trains at this gym, and the days he trained at another one (equipment.json). */
type ThisGym = { since: string; elsewhere: string[] };

/** HIS LAST TURNS AT EACH LIFT, newest first, at most four, from before `before` (so today's target does not move while
 *  he trains). One round trip for every lift: the swap search shows a weight beside whatever he finds. */
export async function getTurns({ since, elsewhere }: ThisGym, before: string): Promise<Map<string, Turn[]>> {
  const rows = await sql`
    select exercise_id, date, json_agg(json_build_array(weight, reps) order by set_idx) as sets
      from (select exercise_id, date, set_idx, weight, reps, dense_rank() over (partition by exercise_id order by date desc) as nth
              from gym_set where ${PERFORMED} and reps > 0 and date >= ${since} and date < ${before} and date <> all(${elsewhere})) t
     where nth <= 4
     group by exercise_id, date
     order by date desc
  `;
  const out = new Map<string, Turn[]>();
  for (const r of rows as unknown as { exercise_id: string; date: string; sets: [number | null, number][] }[]) {
    const list = out.get(r.exercise_id) ?? [];
    list.push({ date: String(r.date).slice(0, 10), sets: r.sets.map(([w, n]) => ({ w: w == null ? null : Number(w), r: Number(n) })) });
    out.set(r.exercise_id, list);
  }
  return out;
}

/** Every weight he has used on each lift at this gym: the pins of a stack are written down nowhere else. */
export async function getKnownWeights({ since, elsewhere }: ThisGym): Promise<Map<string, number[]>> {
  const rows = await sql`
    select exercise_id, json_agg(distinct weight) as w from gym_set
     where ${PERFORMED} and weight > 0 and date >= ${since} and date <> all(${elsewhere}) group by exercise_id`;
  return new Map((rows as unknown as { exercise_id: string; w: number[] }[]).map((r) => [r.exercise_id, r.w.map(Number)]));
}

export interface Workout { date: string; day: string; sets: number; ended: boolean }
/** The workouts of this program, newest first, with how many sets he did in each. */
export async function getWorkouts(days: readonly string[], since: string): Promise<Workout[]> {
  const rows = await sql`
    select s.date, s.day, (s.finished_at is not null) as ended,
           (select count(*)::int from gym_set g where g.date = s.date and g.day = s.day and (g.done = true or g.reps > 0) and g.reps > 0) as sets
      from gym_session s where s.day = any(${[...days]}) and s.date >= ${since}
     order by s.date desc, s.started_at desc nulls last
  `;
  return (rows as unknown as Workout[]).map((r) => ({ date: String(r.date).slice(0, 10), day: r.day, sets: Number(r.sets), ended: !!r.ended }));
}

/** Every set of a few lifts since a date, oldest first: the test table on /gym/program. */
export async function getSetsOf(ids: string[], since: string): Promise<{ id: string; date: string; w: number | null; r: number }[]> {
  const rows = await sql`select exercise_id, date, weight, reps from gym_set where exercise_id = any(${ids}) and ${PERFORMED} and reps > 0 and date >= ${since} order by date, set_idx`;
  return (rows as unknown as { exercise_id: string; date: string; weight: number | null; reps: number }[])
    .map((r) => ({ id: r.exercise_id, date: String(r.date).slice(0, 10), w: r.weight == null ? null : Number(r.weight), r: Number(r.reps) }));
}

export interface Review { date: string; day: string | null; line: string; adjust: Adjust[] }
/** What was read off his last workouts and their notes (scripts/gym-review.mjs writes it, on his laptop). The page works
 *  without it, so a table that does not answer is no review, never an error. */
export async function getReviews(limit = 6): Promise<Review[]> {
  try {
    const rows = await sql`select date, day, line, adjust from gym_review order by date desc, id desc limit ${limit}`;
    return (rows as unknown as Review[]).map((r) => ({ date: String(r.date).slice(0, 10), day: r.day, line: r.line, adjust: Array.isArray(r.adjust) ? r.adjust : [] }));
  } catch {
    return [];
  }
}

/** His notes for some dates, for the page of past workouts. */
export async function getNotesForDates(dates: string[]): Promise<Record<string, string[]>> {
  if (!dates.length) return {};
  const rows = await sql`select date, body from gym_note where date = any(${dates}) order by id`;
  const out: Record<string, string[]> = {};
  for (const r of rows as unknown as { date: string; body: string }[]) (out[String(r.date).slice(0, 10)] ??= []).push(r.body);
  return out;
}

/** What he tapped on /gym, a batch a row (use-taps.ts). Never read by the page. */
export async function addTaps(key: string, date: string, taps: object[]) {
  await sql`insert into gym_tap (key, date, taps) values (${key}, ${date}, ${JSON.stringify(taps)}::jsonb) on conflict (key) do nothing`;
}
