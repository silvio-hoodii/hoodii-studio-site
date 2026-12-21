import 'server-only';
import { sql } from '../health/db';
import { effectiveFinishedAtSql, effectiveStatusSql } from './session-end.mts';

/* SESSION HISTORY. Built 2026-08-27, Decision 7 of docs/GYM-AUDIT-AND-PLAN-2026-08-27.md.
 *
 * WHY IT DID NOT EXIST UNTIL NOW, which is the point of the whole thing. `gym_session` has been
 * written on every session since 2026-05-25 and read by exactly three things: which day is next,
 * whether the last one was cut short, and its own status. **Nothing displayed a single row.** He
 * asked "where is the history of sessions in the app" and the answer was that the app has kept one
 * for three months and never shown it to him.
 *
 * THE FINDING IT EXISTS TO SETTLE. `gym_session` says every one of its 33 rows finished. `gym_set`
 * holds roughly a third of what the programme asked for. Those two records disagree by a factor of
 * three and nothing put them side by side, so nobody could say whether the gap is work he did not
 * type or a prescription that is too big. Those have the same signature and opposite fixes. An
 * earlier attempt to answer it by inference got it wrong, confidently, in a document. This is the
 * instrument instead of the inference.
 *
 * TWO SOURCES, DIFFERENT DEPTHS, AND THEY MUST NOT BE BLENDED:
 *
 *   gym_session + gym_set      33 sessions from 2026-05-25. What he LIFTED: sets, weights, reps.
 *   health_watch_session      698 strength sessions from 2023-04-24. That he TRAINED: minutes, HR.
 *   health_session_detail      80 strength sessions from 2026-04-25. The per-second detail.
 *
 * A row from the middle tier has no sets and never will. The page prints an empty cell and says why
 * once, rather than a zero. `AGENTS.md`'s "cycling has exactly one session ever" is a true statement
 * about health_session_detail (1 row) and false about health_watch_session (76), which is exactly
 * the kind of blend this comment exists to prevent. */

export interface GymLogRow {
  date: string;
  day: string | null;
  dayTitle: string | null;
  status: string | null;
  /** Sets he actually logged as done, with a real rep count. */
  setsLogged: number;
  /** Extra lifts and filled rests (off_plan), counted apart from the plan's x/y. */
  extrasLogged: number;
  /** What the programme asked for, stamped when the session started. Null for the 33 rows that
   *  predate the column: see content/gym/migrate-sets-prescribed.mjs for why they are not
   *  backfilled. */
  setsPrescribed: number | null;
  /** Distinct exercises touched. */
  exercises: number;
  /** Minutes the PAGE was open: finished_at minus started_at. NOT session duration. One row reads
   *  330 minutes because the tab was left open, so anything rendering this must label it as such
   *  or prefer `watchMinutes`. */
  pageOpenMin: number | null;
  /** What the watch independently recorded for that date, where it recorded anything. This is the
   *  trustworthy duration and the reason the unreliable one above is kept rather than hidden: two
   *  numbers that disagree are information, one number that might be wrong is not. */
  watchMinutes: number | null;
  /** First logged set to last, for a date the watch has no reading for. See SET_SPAN. */
  setMinutes: number | null;
  /** Percent of the watch session under 110 bpm, where the per-second detail reached this date. */
  pctEasy: number | null;
}

/* THE SETS NUMERATOR, in the same scope as its denominator. `sets_prescribed` counts the day's
 * programme, so the count beside it must too: off-plan and fill sets (`off_plan = true`, written by
 * upsertSet) were counted and a row could read 14/12. And a set is performed when it is ticked OR has
 * reps typed, the PERFORMED rule in ./db.ts; `done = true` alone left typed-but-unticked sets out.
 * A compile-time constant with no input in it, the same construction as PERFORMED there. */
/* The other half of the same day: extra lifts and filled rests. Counted apart so the on-plan x/y stays
   honest and the extras are not invisible: a Stations-only day read "0" over a list of its sets
   (2026-12-04 audit). */
const EXTRA_PERFORMED = sql.unsafe('s.reps is not null and s.reps > 0 and coalesce(s.off_plan, false) = true');
const ON_PLAN_PERFORMED = sql.unsafe(
  '(s.done = true or (s.reps is not null and s.reps > 0)) and s.reps is not null and s.reps > 0 and coalesce(s.off_plan, false) = false',
);

/* THE FINISH AND THE STATUS ARE DERIVED, since 2026-10-18 (src/lib/gym/session-end.mts). An open row
 * past the live window ends at its last set, so page_open_min can no longer read "still running" or
 * be stamped from now(), and `status` reads 'active' only while he could still be training. */
/* ONE ROW PER GYM DAY, since 2026-12-20. Home and Free sets open a session row of their own ('free'), and
 * every count below is per DATE, so a gym morning with a home evening listed the date twice with the same
 * sets. The free row shows only on a date with no gym session; its sets still count as that date's extras. */
const NOT_DOUBLED = sql.unsafe(
  `not (g.day is not distinct from 'free' and exists (select 1 from gym_session o where o.date = g.date and o.day is distinct from 'free'))`,
);
/* HOME AND STATIONS SETS ARE NOT THE GYM'S EXTRAS (2026-12-20 audit, real writes on a scratch branch): a
   home evening read as "+3 extra lifts" on that morning's Lower 1. Counted apart and shown as "home N". */
const AWAY = sql.unsafe(`(s.exercise_id like 'hm-%' or s.exercise_id like 'st-%')`);
/* FROM THE FIRST LOGGED SET TO THE LAST, in minutes, since 2026-12-21: what the Time column shows when the
   watch has no reading. The watch has recorded no lifting since 2026-10-12, so every newer row read "-".
   It runs a little under the watch where both exist (58 against 71, 92 against 92). Under ten minutes is a
   session typed in at the end and over four hours is a set added that night: neither is a length, so blank. */
const SET_SPAN = sql.unsafe(`(
  select case when max(s.logged_at) - min(s.logged_at) between interval '10 minutes' and interval '4 hours'
              then round(extract(epoch from (max(s.logged_at) - min(s.logged_at))) / 60)::int end
    from gym_set s
   where s.date = g.date and s.day is not distinct from g.day and s.reps > 0
     and not (s.exercise_id like 'hm-%' or s.exercise_id like 'st-%'))`);
const FINISHED_AT = sql.unsafe(effectiveFinishedAtSql('g'));
const STATUS = sql.unsafe(effectiveStatusSql('g'));

/** The app's own record, newest first. */
export async function getGymLog(limit = 5, offset = 0): Promise<GymLogRow[]> {
  const rows = await sql`
    select
      g.date,
      g.day,
      g.day_title,
      ${STATUS} as status,
      g.sets_prescribed,
      round(extract(epoch from (${FINISHED_AT} - g.started_at)) / 60)::int as page_open_min,
      (select count(*)::int from gym_set s
         where s.date = g.date and ${ON_PLAN_PERFORMED}) as sets_logged,
      (select count(*)::int from gym_set s
         where s.date = g.date and ${EXTRA_PERFORMED}) as extras_logged,
      (select count(distinct s.exercise_id)::int from gym_set s
         where s.date = g.date and ${ON_PLAN_PERFORMED}) as exercises,
      (select sum(coalesce(w.minutes, 0))::int from health_watch_session w
         where w.date = g.date and w.kind = 'strength') as watch_minutes,
      ${SET_SPAN} as set_minutes,
      (select round(avg(d.pct_easy))::int from health_session_detail d
         where d.date = g.date and d.kind = 'strength') as pct_easy
    from gym_session g
    where ${NOT_DOUBLED}
    order by g.date desc
    limit ${limit} offset ${offset}
  `;
  return (rows as unknown as Record<string, unknown>[]).map((r) => ({
    date: String(r.date).slice(0, 10),
    day: (r.day as string) ?? null,
    dayTitle: (r.day_title as string) ?? null,
    status: (r.status as string) ?? null,
    setsLogged: Number(r.sets_logged ?? 0),
    extrasLogged: Number(r.extras_logged ?? 0),
    setsPrescribed: r.sets_prescribed == null ? null : Number(r.sets_prescribed),
    exercises: Number(r.exercises ?? 0),
    pageOpenMin: r.page_open_min == null ? null : Number(r.page_open_min),
    watchMinutes: r.watch_minutes ? Number(r.watch_minutes) : null,
    setMinutes: r.set_minutes == null ? null : Number(r.set_minutes),
    pctEasy: r.pct_easy == null ? null : Number(r.pct_easy),
  }));
}

export async function countGymLog(): Promise<number> {
  const rows = await sql`select count(*)::int n from gym_session g where ${NOT_DOUBLED}`;
  return Number((rows[0] as { n: number }).n);
}

/** Every set of one date, for expanding a row in place. */
export interface LoggedSet {
  exerciseId: string;
  exerciseName: string | null;
  setIdx: number;
  weight: number | null;
  reps: number | null;
  swappedFrom: string | null;
  estimated: boolean | null;
}

export async function getSetsForDates(dates: string[]): Promise<Record<string, LoggedSet[]>> {
  if (!dates.length) return {};
  const rows = await sql`
    select date, exercise_id, exercise_name, set_idx, weight, reps, swapped_from, estimated
    from gym_set
    where date = any(${dates}) and reps is not null and reps > 0
    order by date desc, exercise_id, set_idx
  `;
  const out: Record<string, LoggedSet[]> = {};
  for (const r of rows as unknown as Record<string, unknown>[]) {
    const d = String(r.date).slice(0, 10);
    (out[d] ??= []).push({
      exerciseId: String(r.exercise_id),
      exerciseName: (r.exercise_name as string) ?? null,
      setIdx: Number(r.set_idx),
      weight: r.weight == null ? null : Number(r.weight),
      reps: r.reps == null ? null : Number(r.reps),
      swappedFrom: (r.swapped_from as string) ?? null,
      estimated: r.estimated == null ? null : Boolean(r.estimated),
    });
  }
  return out;
}

/* ONE TABLE, NOT TWO TIERS. Rewritten 2026-08-27 within the hour, on his reading of the first
 * version: "all says strenght so whats the point i think the important part is the first one, or
 * either one table with all of it".
 *
 * He is right twice. The second table had a `Kind` column reading "strength" on all 31 rows, on a
 * page whose entire subject is lifting, and splitting the record in two cost a heading, three
 * paragraphs of explanation and a duplicate set of column labels to say something the data says by
 * itself: a session with an empty Sets cell is one the app has no record of. **The absence is the
 * finding, and it needs no prose.**
 *
 * This is the same mistake as the header prose cut earlier today, one level up: explaining a
 * structure instead of building one that does not need explaining. */
export interface CombinedRow {
  date: string;
  /** The programme day KEY as stored (monday/tuesday/...), or null where only the watch saw it. Raw
   *  on purpose: the display label is derived from the live programme by the caller, because sixteen
   *  distinct `day_title` strings exist in this table across three generations of the programme
   *  model, four of them containing an EM DASH ("Upper A - Press" with U+2014) and four from a model
   *  that had no day names at all ("BB Back Squat Lead"). Rendering the stored string put an em dash
   *  on his screen, which lint-prose cannot see because it is data, not repo text. */
  dayKey: string | null;
  /** The stored title, kept so a row from a generation the programme no longer has can still say
   *  something rather than nothing. */
  dayTitle: string | null;
  /** Null where only the watch saw it. Zero is a real and different answer: the app opened a session
   *  that day and nothing was typed into it. */
  setsLogged: number | null;
  /** Extra lifts and filled rests, shown as "+N" beside the plan's count. */
  extrasLogged: number;
  /** Home and Stations sets (`hm-`, `st-`) of that date, shown apart from the gym's "+N" (2026-12-20). */
  awayLogged: number;
  setsPrescribed: number | null;
  minutes: number | null;
  pctEasy: number | null;
  /** True where `gym_session` has a row, so the caller knows whether an expansion exists. */
  hasApp: boolean;
}

/** The app's record and the watch's, merged on date, newest first.
 *
 *  A date the app knows takes the app's row and the watch's minutes; a date only the watch knows
 *  becomes a row with no day and no sets. Watch minutes are summed per date because two sessions can
 *  share one, and the page shows one row per date rather than pretending to know which was which. */
export async function getCombinedLog(limit = 100): Promise<CombinedRow[]> {
  const rows = await sql`
    with app as (
      select g.date, g.day, g.day_title, g.sets_prescribed,
        (select count(*)::int from gym_set s
           where s.date = g.date and ${ON_PLAN_PERFORMED}) as sets_logged,
        (select count(*)::int from gym_set s
           where s.date = g.date and ${EXTRA_PERFORMED} and not ${AWAY}) as extras_logged,
        (select count(*)::int from gym_set s
           where s.date = g.date and ${EXTRA_PERFORMED} and ${AWAY}) as away_logged,
        ${SET_SPAN} as set_minutes
      from gym_session g
      where ${NOT_DOUBLED}
    ),
    watch as (
      select w.date, sum(coalesce(w.minutes, 0))::int as minutes
      from health_watch_session w where w.kind = 'strength' group by w.date
    ),
    dates as (
      select date from app union select date from watch
    )
    select d.date, a.day, a.day_title, a.sets_prescribed, a.sets_logged, a.extras_logged, a.away_logged,
      coalesce(nullif(w.minutes, 0), a.set_minutes) as minutes,
      (select round(avg(x.pct_easy))::int from health_session_detail x
         where x.date = d.date and x.kind = 'strength') as pct_easy,
      (a.date is not null) as has_app
    from dates d
    left join app a on a.date = d.date
    left join watch w on w.date = d.date
    order by d.date desc
    limit ${limit}
  `;
  return (rows as unknown as Record<string, unknown>[]).map((r) => ({
    date: String(r.date).slice(0, 10),
    dayKey: (r.day as string) ?? null,
    dayTitle: (r.day_title as string) ?? null,
    setsLogged: r.has_app ? Number(r.sets_logged ?? 0) : null,
    extrasLogged: r.has_app ? Number(r.extras_logged ?? 0) : 0,
    awayLogged: r.has_app ? Number(r.away_logged ?? 0) : 0,
    setsPrescribed: r.sets_prescribed == null ? null : Number(r.sets_prescribed),
    minutes: r.minutes ? Number(r.minutes) : null,
    pctEasy: r.pct_easy == null ? null : Number(r.pct_easy),
    hasApp: Boolean(r.has_app),
  }));
}

/** How many dates exist across both records, so the cap can be stated honestly. */
export async function countCombinedLog(): Promise<number> {
  const rows = await sql`
    select count(*)::int n from (
      select date from gym_session
      union
      select date from health_watch_session where kind = 'strength'
    ) t
  `;
  return Number((rows[0] as { n: number }).n);
}

/* ---------------------------------------------------------------------------------------------
 * THE WATCH'S RECORD, for the surfaces whose whole history is the watch.
 * ------------------------------------------------------------------------------------------- */

export interface WatchLogRow {
  /** The session's own identity: the per-second detail's uuid where it exists, else the watch's
   *  (start_time, kind) key. Two sessions can share a date, so the date is not a key. */
  uuid: string;
  date: string;
  kind: string;
  minutes: number | null;
  distanceM: number | null;
  avgHr: number | null;
  /** Only where health_session_detail holds this session. Null is common and honest. */
  pctEasy: number | null;
  avgCadence: number | null;
  /** True when the per-second detail exists for this session, so a page can say which rows are
   *  thin rather than printing blanks that look like zeroes. */
  hasDetail: boolean;
}

/** `kinds` is a list because the watch splits what a person calls one activity: running outdoors and
 *  treadmill are separate kinds, and both are "running" to him. Same reasoning as
 *  getRecentSessions in ./session.ts, which maps 'treadmill' to ['treadmill','running'].
 *
 *  JOINED ON THE SESSION, NOT THE DATE, since 2026-09-27. It averaged every detail row of the same
 *  date and kind into each watch row, so two runs on one day printed the same blended distance and
 *  heart rate twice. `health_session_detail` and `health_watch_session` share (start_time, kind),
 *  checked against Neon: every detail row for running, treadmill and cycling matches one watch row. */
export async function getWatchLog(kinds: string[], limit = 5, offset = 0): Promise<WatchLogRow[]> {
  const rows = await sql`
    select
      coalesce(d.uuid, w.start_time || '|' || w.kind) as uuid,
      w.date, w.kind, coalesce(w.minutes, 0)::int as minutes,
      round(d.distance_m)::int as distance_m,
      d.avg_hr,
      round(d.pct_easy)::int as pct_easy,
      round(d.avg_cadence)::int as avg_cadence,
      (d.uuid is not null) as has_detail
    from health_watch_session w
    left join health_session_detail d on d.start_time = w.start_time and d.kind = w.kind
    where w.kind = any(${kinds})
    order by w.date desc, w.start_time desc
    limit ${limit} offset ${offset}
  `;
  return (rows as unknown as Record<string, unknown>[]).map((r) => ({
    uuid: String(r.uuid),
    date: String(r.date).slice(0, 10),
    kind: String(r.kind),
    minutes: r.minutes == null ? null : Number(r.minutes),
    distanceM: r.distance_m == null ? null : Number(r.distance_m),
    avgHr: r.avg_hr == null ? null : Number(r.avg_hr),
    pctEasy: r.pct_easy == null ? null : Number(r.pct_easy),
    avgCadence: r.avg_cadence == null ? null : Number(r.avg_cadence),
    hasDetail: Boolean(r.has_detail),
  }));
}

export async function countWatchLog(kinds: string[]): Promise<number> {
  const rows = await sql`select count(*)::int n from health_watch_session where kind = any(${kinds})`;
  return Number((rows[0] as { n: number }).n);
}

/** Oldest date the watch has for these kinds, so a page can say how far back it goes rather than
 *  implying the rows it shows are the whole record. */
export async function watchLogSpan(kinds: string[]): Promise<{ first: string | null; last: string | null }> {
  const rows = await sql`
    select min(date) as first, max(date) as last
    from health_watch_session where kind = any(${kinds})
  `;
  const r = rows[0] as { first: string | null; last: string | null };
  return {
    first: r.first ? String(r.first).slice(0, 10) : null,
    last: r.last ? String(r.last).slice(0, 10) : null,
  };
}
