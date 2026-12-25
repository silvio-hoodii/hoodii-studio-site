import 'server-only';
import { sql } from './db';

/* PAST WORKOUTS, for /gym/log. One row per date: what the app holds, and the watch's minutes. A date only the watch saw
 * is a row too, because he trained that day and nothing was written down (his ruling, 2026-08-27: one table, not two). */

/* One line per date, named after the workout with the most sets: a set tapped by mistake and taken back, then another
   workout, leaves two sessions. Home and free sets had a session of their own ('free'), which names a date only when
   nothing else does. */
const APP = sql.unsafe(
  `(select distinct on (g.date) g.date, g.day, g.day_title from gym_session g
     order by g.date, (g.day is not distinct from 'free'),
              (select count(*) from gym_set x where x.date = g.date and x.day is not distinct from g.day and x.reps > 0) desc, g.id)`,
);
/* First set to last, for a date the watch has no reading for. Under ten minutes was typed in at the end and over four
   hours is a set added that night: neither is a length. */
const SPAN = sql.unsafe(
  `(select case when max(s.logged_at) - min(s.logged_at) between interval '10 minutes' and interval '4 hours'
               then round(extract(epoch from (max(s.logged_at) - min(s.logged_at))) / 60)::int end
      from gym_set s where s.date = d.date and s.day is not distinct from a.day and s.reps > 0)`,
);

export interface PastRow {
  date: string;
  /** The workout's key as stored, or null where only the watch saw it. */
  dayKey: string | null;
  dayTitle: string | null;
  minutes: number | null;
  /** False on a date only the watch knows. */
  hasApp: boolean;
}

export async function getPast(limit: number): Promise<{ rows: PastRow[]; total: number }> {
  const rows = (await sql`
    with app as ${APP},
    watch as (select date, sum(coalesce(minutes, 0))::int as minutes from health_watch_session where kind = 'strength' group by date),
    dates as (select date from app union select date from watch)
    select d.date, a.day, a.day_title, coalesce(nullif(w.minutes, 0), ${SPAN}) as minutes, (a.date is not null) as has_app, count(*) over ()::int as total
      from dates d left join app a on a.date = d.date left join watch w on w.date = d.date
     order by d.date desc limit ${limit}
  `) as unknown as Record<string, unknown>[];
  return {
    total: Number(rows[0]?.total ?? 0),
    rows: rows.map((r) => ({
      date: String(r.date).slice(0, 10), dayKey: (r.day as string) ?? null, dayTitle: (r.day_title as string) ?? null,
      minutes: r.minutes ? Number(r.minutes) : null, hasApp: Boolean(r.has_app),
    })),
  };
}

export interface LoggedSet { exerciseId: string; exerciseName: string | null; weight: number | null; reps: number; estimated: boolean }

/** Every set of these dates, the lifts in the order he did them. */
export async function getSetsForDates(dates: string[]): Promise<Record<string, LoggedSet[]>> {
  if (!dates.length) return {};
  const rows = (await sql`
    select date, exercise_id, exercise_name, weight, reps, estimated
      from gym_set
     where date = any(${dates}) and reps > 0
     order by date desc, min(logged_at) over (partition by date, exercise_id), exercise_id, set_idx
  `) as unknown as Record<string, unknown>[];
  const out: Record<string, LoggedSet[]> = {};
  for (const r of rows) {
    (out[String(r.date).slice(0, 10)] ??= []).push({
      exerciseId: String(r.exercise_id), exerciseName: (r.exercise_name as string) ?? null,
      weight: r.weight == null ? null : Number(r.weight), reps: Number(r.reps), estimated: Boolean(r.estimated),
    });
  }
  return out;
}
