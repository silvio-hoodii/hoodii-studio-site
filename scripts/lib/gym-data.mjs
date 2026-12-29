/** The gym's files and his sets, for the scripts that run outside the site. The queries are the ones the page makes
 *  (src/lib/gym/db.ts), so a script and the page work out the same next weight. */
import { readFileSync } from 'node:fs';
import { neon } from '@neondatabase/serverless';
import { databaseUrl } from './db-url.mjs';

export const content = (file) => JSON.parse(readFileSync(new URL(`../../content/gym/${file}`, import.meta.url), 'utf8'));
export const files = () => ({ program: content('program.json'), catalogue: content('movements.json'), equipment: content('equipment.json') });

/** The database, or null when this machine has no address for one. */
export function connect() {
  const url = databaseUrl();
  return url ? neon(url) : null;
}

/** The site's day: UTC-6 all year (src/lib/day.ts). */
export const siteDay = (ms = Date.now()) => new Date(ms - 6 * 3600e3).toISOString().slice(0, 10);

/** `gym`: equipment.json, for the days he trained at another one. */
export async function turnsOf(sql, gym, before, since = gym.since) {
  const rows = await sql`
    select exercise_id, date, json_agg(json_build_array(weight, reps) order by set_idx) as sets
      from gym_set where (done = true or reps > 0) and reps > 0 and date >= ${since} and date < ${before} and date <> all(${gym.elsewhere})
     group by exercise_id, date order by date desc`;
  const out = new Map();
  for (const r of rows) out.set(r.exercise_id, [...(out.get(r.exercise_id) ?? []), { date: String(r.date).slice(0, 10), sets: r.sets.map(([w, n]) => ({ w: w == null ? null : Number(w), r: Number(n) })) }]);
  return out;
}

export async function knownOf(sql, gym) {
  const rows = await sql`select exercise_id, json_agg(distinct weight) as w from gym_set where (done = true or reps > 0) and weight > 0 and date >= ${gym.since} and date <> all(${gym.elsewhere}) group by exercise_id`;
  return new Map(rows.map((r) => [r.exercise_id, r.w.map(Number)]));
}

export async function reviewsOf(sql, before) {
  const rows = await sql`select date, day, line, adjust from gym_review where date < ${before} order by date desc, id desc limit 6`;
  return rows.map((r) => ({ date: String(r.date).slice(0, 10), day: r.day, line: r.line, adjust: Array.isArray(r.adjust) ? r.adjust : [] }));
}
