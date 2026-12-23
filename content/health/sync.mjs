#!/usr/bin/env node
/**
 * Mirrors HealthOS/healthos.db (body_comp, watch_sessions, recovery_freshness, swim_pb,
 * session_detail), HealthOS/swimming-sessions.json and HealthOS/swim-laps.json into the health_*
 * tables in Postgres, so the dashboard does not depend on the laptop being reachable. healthos.db
 * stays canonical; nothing here is re-derived, only copied.
 *
 *   node content/health/sync.mjs [--dry-run]
 *
 * Was `migrate-from-sqlite.mjs`, a name that described a one-time act. It never was one: every
 * statement in here is an upsert keyed on the destination table's primary key, so it has always
 * been safe to re-run. What was missing was anything RUNNING it, which is why /health showed a
 * measurement from 2026-08-09 as the current weight for six days. HealthOS/sync/run-health-sync.ps1
 * is the scheduled counterpart.
 *
 * It also writes a `health_sync` row every time, successful or not. Until it did, the page could not
 * distinguish "he has not weighed himself in three weeks" from "the mirror stopped three weeks
 * ago", and it printed the same sentence for both. Same lesson /music learned from a Spotify token
 * that dies silently: log the run, not only the data.
 *
 * `--dry-run` reads everything, writes nothing, and prints what it would change. Use it before the
 * first real run on a store that holds his actual measurements.
 */
import { DatabaseSync } from 'node:sqlite';
import { Client } from '@neondatabase/serverless';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/* Reads .env.local itself rather than expecting the environment to carry it, because the thing
   that runs this is a scheduled task with no shell profile. Parsed here and not sourced, for the
   reason content/curio/sync.mjs records: the file is CRLF, and sourcing it in a shell exports every
   name with a trailing carriage return, so every lookup misses and the failure reads as "no
   connection string". */
if (existsSync('.env.local')) {
  for (const line of readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const HEALTHOS_DIR = resolve(import.meta.dirname, '..', '..', '..', 'HealthOS');
const SQLITE_PATH = resolve(HEALTHOS_DIR, 'healthos.db');
const SWIM_JSON_PATH = resolve(HEALTHOS_DIR, 'swimming-sessions.json');
const SWIM_LAPS_PATH = resolve(HEALTHOS_DIR, 'swim-laps.json');
const CURRENT_JSON_PATH = resolve(HEALTHOS_DIR, 'current.json');

const url = process.env.HEALTH_DATABASE_URL || process.env.GYM_DATABASE_URL || process.env.KITCHEN_DATABASE_URL;
if (!url) throw new Error('HEALTH_DATABASE_URL (or GYM_DATABASE_URL / KITCHEN_DATABASE_URL) not set');

const DRY = process.argv.includes('--dry-run');

const db = new DatabaseSync(SQLITE_PATH, { readOnly: true });
/* EVERY STATEMENT HAS A TIME LIMIT, since 2026-12-23. The connection died 20 rows into the per-session step and this
   waited on it for ever, as it had on 2026-09-23: no error, no failure row, and a daily run frozen until somebody looked.
   Now it fails within a minute, says so, and run-health-sync.ps1 tries again. */
async function connect() {
  const c = new Client({ connectionString: url, query_timeout: 60_000, connectionTimeoutMillis: 20_000 });
  c.on('error', () => {}); // a socket that drops is reported by the statement that was using it
  await c.connect();
  return c;
}
let client = await connect();

/* Counted rather than assumed: a run that writes nothing because sqlite went missing must not look
   like a run that writes nothing because nothing changed. */
const before = DRY
  ? await Promise.all([
      client.query('select count(*)::int n from health_body_comp'),
      client.query('select count(*)::int n from health_watch_session'),
      client.query('select count(*)::int n from health_swim_session'),
      client.query('select count(*)::int n from health_swim_length'),
    ]).then((r) => r.map((x) => x.rows[0].n))
  : null;

const q = async (text, params) => (DRY ? null : client.query(text, params));

/* 500 rows a statement. One statement per row was 2,450 trips from his laptop to Oregon, minutes long, and any of them could
   be the one the connection died on. The rows go as JSON read back through the table's own column types, so a value that
   does not fit its column still stops the run, as it did one row at a time. `undefined` would vanish from JSON: sqlite
   gives null, never undefined. */
async function upsertRows(table, key, rows) {
  if (DRY || !rows.length) return rows.length;
  const cols = Object.keys(rows[0]);
  const set = cols.filter((c) => !key.includes(c)).map((c) => `${c} = excluded.${c}`).join(', ');
  let done = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const part = rows.slice(i, i + 500);
    await client.query(
      `insert into ${table} (${cols.join(', ')})
       select ${cols.join(', ')} from jsonb_populate_recordset(null::${table}, $1::jsonb)
       on conflict (${key.join(', ')}) do update set ${set}`,
      [JSON.stringify(part)],
    );
    done += part.length;
  }
  return done;
}

/* Declared out here so the report below can still say how far it got when a run fails halfway,
   which is the run most worth reading. */
let failure = null;
let bodyComp = [];
let watchSessions = [];
let swims = [];
let bcWritten = 0;
let wsWritten = 0;
let swWritten = 0;
let targetWritten = 0;
let recWritten = 0;
let pbWritten = 0;
let detailWritten = 0;
let laps = [];
let lapWritten = 0;
let dailyRows = [];
let dailyWritten = 0;

try {

// --- body_comp ---------------------------------------------------------------
bodyComp = db.prepare(`
  select date, source, kg, bf_pct, fat_kg, lean_kg, skm_kg, water_kg, bmr_cal, bmi, logged_at
  from body_comp
`).all();
bcWritten = await upsertRows('health_body_comp', ['date', 'source'], bodyComp);

/* A READING THAT MOVED DAYS MUST NOT EXIST TWICE.
 *
 * Every write above is an upsert, so this mirror can gain a row and can change one, and has never
 * been able to LOSE one. That is invisible while dates only ever get appended, and it stopped being
 * invisible on 2026-09-08: parse-body-metrics.js had been filing any weigh-in taken after 18:00 UTC
 * under the following day, 15 of 211 of them. Correcting it moved those rows to their real dates and
 * Postgres then held BOTH, 218 rows against sqlite's 204, so /health had fourteen phantom weigh-ins
 * that healthos.db said nothing about.
 *
 * sqlite is canonical, so a key it does not have does not belong here. Guarded on sqlite having
 * returned rows at all: an empty read is a broken read, and clearing his entire measurement history
 * on the strength of one would be far worse than the duplicates this removes. */
if (!DRY && bodyComp.length) {
  const res = await client.query(
    `delete from health_body_comp b
      where not exists (
        select 1 from unnest($1::text[], $2::text[]) as k(date, source)
         where k.date = b.date and k.source = b.source
      )`,
    [bodyComp.map((r) => r.date), bodyComp.map((r) => r.source)],
  );
  if (res.rowCount) {
    console.log(`body_comp: dropped ${res.rowCount} row(s) sqlite no longer has (a corrected date leaves its old one behind)`);
  }
}

/* HIS CLOCK, mirrored alongside the UTC instant.
 *
 * `start_time` is the UTC timestamp Samsung recorded and it stays the key, untouched. What it never
 * carried was any marker saying it was UTC, so it reads as a local time and on 2026-09-08 it was
 * reported to him as one: a 1:12 pm session became "19:12". `start_local` carries its own offset in
 * the string, which is what makes that mistake unavailable rather than merely discouraged.
 *
 * Added here rather than in a migration file because this script is the only writer of these tables
 * and runs on every sync, so the column and the value that fills it ship together. */
for (const [table, col] of [
  ['health_watch_session', 'start_local'], ['health_watch_session', 'tz_offset'],
  ['health_session_detail', 'start_local'], ['health_session_detail', 'tz_offset'],
  ['health_swim_session', 'start_local'], ['health_swim_length', 'session_start_local'],
]) {
  if (!DRY) await client.query(`alter table ${table} add column if not exists ${col} text`);
}
// rest_after_ms carries watch pauses since 2026-09-11; this keeps the watch's own rest detection beside it.
if (!DRY) await client.query('alter table health_swim_length add column if not exists rest_recorded_ms integer');

/* --- watch_sessions: EVERY training kind, walking excluded ------------------------------------
 *
 * Was `kind in ('strength','swimming')`, which is why no run or bike has ever reached this site.
 * He ran on 2026-08-18 and biked on 2026-08-19, both prescribed by /gym/conditioning, and both were
 * invisible here. That is not cosmetic: the week surface counts CONSECUTIVE TRAINING DAYS against
 * the max-of-3 rule, so a morning-run-only day arrived as a rest day and the count came out wrong in
 * the direction that matters, reporting more recovery than he took.
 *
 * An allowlist is the wrong shape for the same reason it was wrong in import-watch-sessions.mjs: it
 * fails silently and in the reassuring direction when he takes up something new. Excluding walking
 * by name inverts that. A kind nobody anticipated now arrives and counts, and the thing that has to
 * be maintained is the short list of what is NOT training rather than the open list of what is. */
watchSessions = db.prepare(`
  select date, start_time, start_local, tz_offset, kind, minutes, calories, avg_hr
  from watch_sessions where kind <> 'walking'
`).all();
wsWritten = await upsertRows('health_watch_session', ['start_time', 'kind'], watchSessions);

/* A SESSION RENAMED IS A SESSION DUPLICATED, because the key is (start_time, kind) and an upsert
   under a new name inserts beside the old row rather than replacing it. Nothing here ever deleted,
   so the mirror could only grow.
   Found 2026-08-22, splitting Samsung's type 0 into `other` (he pressed start and picked "Other
   workout") and `other-auto` (the watch invented it ten minutes in). sqlite held 1787 rows and the
   run reported 1787 written; Postgres came out at 1874. Every one of those 87 sessions was in the
   week strip twice. The run's own success line said nothing, which is why the two stores are
   compared below rather than trusted. */
if (watchSessions.length) {
  const res = await q(
    `delete from health_watch_session hws
      where exists (
        select 1 from unnest($1::text[], $2::text[]) as s(start_time, kind)
         where s.start_time = hws.start_time and s.kind <> hws.kind
      )`,
    [watchSessions.map((r) => r.start_time), watchSessions.map((r) => r.kind)],
  );
  if (res?.rowCount) console.log(`watch_session: dropped ${res.rowCount} rows filed under a kind this build no longer gives them`);
}

/* SESSIONS HE HAS DISOWNED, deleted here as well as in sqlite.
 *
 * Everything above this line is an upsert, which is the right shape for a mirror that only ever
 * gains rows and is exactly wrong for one that loses them: a session removed upstream has no way
 * to reach this store, so it would sit on /health and /gym forever while healthos.db said it never
 * happened. That is the failure the row-count reconciliation at the bottom of this file exists to
 * catch, and catching it after the fact is not the same as not causing it.
 *
 * Keyed off the same HealthOS/disowned-sessions.json the importers read, so there is one list. */
const disownedPath = resolve(HEALTHOS_DIR, 'disowned-sessions.json');
let disownedStarts = [];
if (existsSync(disownedPath)) {
  const parsed = JSON.parse(readFileSync(disownedPath, 'utf8'));
  if (!Array.isArray(parsed.sessions)) throw new Error('disowned-sessions.json has no `sessions` array');
  disownedStarts = parsed.sessions.map((r) => {
    if (!r?.start_time) throw new Error(`disowned-sessions.json entry with no start_time: ${JSON.stringify(r)}`);
    return r.start_time;
  });
}
if (disownedStarts.length) {
  const ws = await q('delete from health_watch_session where start_time = any($1::text[])', [disownedStarts]);
  const sd = await q('delete from health_session_detail where start_time = any($1::text[])', [disownedStarts]);
  const n = (ws?.rowCount || 0) + (sd?.rowCount || 0);
  console.log(
    n
      ? `disowned: dropped ${ws?.rowCount || 0} watch_session and ${sd?.rowCount || 0} session_detail row(s) he says did not happen`
      : `disowned: ${disownedStarts.length} session(s) listed, none present in the mirror`,
  );
}

/* --- recovery freshness ----------------------------------------------------------------------
 * One row per metric, and the week surface refuses to present its rest-day arithmetic as a recovery
 * judgment while these are old. `if exists` rather than a hard read: an older healthos.db that
 * predates the table must not fail the whole mirror, which also carries his weight. */
const hasRecovery = db
  .prepare(`select count(*) c from sqlite_master where type = 'table' and name = 'recovery_freshness'`)
  .get().c > 0;
if (hasRecovery) {
  for (const r of db.prepare('select metric, last_seen, rows, export_dir, imported_at from recovery_freshness').all()) {
    await q(
      `insert into health_recovery (metric, last_seen, rows, export_dir, imported_at)
       values ($1,$2,$3,$4,$5)
       on conflict (metric) do update set
         last_seen = excluded.last_seen, rows = excluded.rows,
         export_dir = excluded.export_dir, imported_at = excluded.imported_at`,
      [r.metric, r.last_seen, r.rows, r.export_dir, r.imported_at],
    );
    recWritten++;
  }
} else {
  console.log('recovery_freshness not in healthos.db yet: run HealthOS/server/import-watch-sessions.mjs');
}

/* --- swim personal bests -------------------------------------------------------------------
 * Same `if exists` guard as recovery above: an older healthos.db that predates the table must not
 * fail the whole mirror, which also carries his weight. */
const hasPb = db
  .prepare(`select count(*) c from sqlite_master where type = 'table' and name = 'swim_pb'`)
  .get().c > 0;
if (hasPb) {
  for (const r of db.prepare('select distance_m, achieved_on, duration_ms, imported_at from swim_pb').all()) {
    await q(
      `insert into health_swim_pb (distance_m, achieved_on, duration_ms, imported_at)
       values ($1,$2,$3,$4)
       on conflict (distance_m, achieved_on, duration_ms) do update set imported_at = excluded.imported_at`,
      [r.distance_m, r.achieved_on, r.duration_ms, r.imported_at],
    );
    pbWritten++;
  }
} else {
  console.log('swim_pb not in healthos.db yet: run HealthOS/server/import-watch-sessions.mjs');
}

/* --- per-session detail ----------------------------------------------------------------------
 * The heart-rate trace, the swim splits and the treadmill cadence. Guarded like the others so an
 * older healthos.db cannot fail the whole mirror. */
const hasDetail = db
  .prepare(`select count(*) c from sqlite_master where type = 'table' and name = 'session_detail'`)
  .get().c > 0;
if (hasDetail) {
  const rows = db.prepare(`select uuid, date, kind, start_time, start_local, tz_offset, minutes,
    distance_m, calories,
    avg_hr, max_hr, min_hr, pct_easy, pool_length, lengths, avg_swolf, avg_cycles, stroke_rate,
    avg_cadence, max_cadence, detail, imported_at from session_detail`).all();
  detailWritten = await upsertRows('health_session_detail', ['uuid'], rows.map((r) => ({ ...r, detail: r.detail == null ? null : JSON.parse(r.detail) })));
} else {
  console.log('session_detail not in healthos.db yet: run HealthOS/server/import-session-detail.mjs');
}

/* --- daily movement: the only continuous record of him there is -------------------------------
 *
 * 2,592 days back to 2018-11-13, from HealthOS/server/import-daily-movement.mjs. Chunked like the
 * lengths because it is the second-largest write in this file, and every column is a plain scalar
 * so one unnest handles the lot.
 *
 * `partial` travels with the row rather than being recomputed here. The newest day in an export is
 * always half a day, and a rule that each reader has to remember is a rule that one reader will
 * forget: see src/lib/health/daily.ts, where every query says `not partial` in one place. */
dailyRows = db.prepare(`
  select date, partial, steps, run_steps, walk_steps, distance_m, step_cal, active_cal, rest_cal,
         active_min, exercise_min, walk_min, run_min, other_min, longest_active_min,
         move_hours, move_hours_target, floors, floors_target, exercise_min_target,
         active_cal_target, score, sh_ver
    from daily_movement order by date
`).all();
{
  const CHUNK = 500;
  for (let i = 0; i < dailyRows.length; i += CHUNK) {
    const c = dailyRows.slice(i, i + CHUNK);
    await q(
      `insert into health_daily (date, partial, steps, run_steps, walk_steps, distance_m, step_cal,
         active_cal, rest_cal, active_min, exercise_min, walk_min, run_min, other_min,
         longest_active_min, move_hours, move_hours_target, floors, floors_target,
         exercise_min_target, active_cal_target, score, sh_ver)
       select * from unnest($1::text[], $2::boolean[], $3::int[], $4::int[], $5::int[], $6::real[],
         $7::real[], $8::real[], $9::real[], $10::int[], $11::int[], $12::int[], $13::int[],
         $14::int[], $15::int[], $16::int[], $17::int[], $18::real[], $19::int[], $20::int[],
         $21::real[], $22::real[], $23::text[])
       on conflict (date) do update set
         partial = excluded.partial, steps = excluded.steps, run_steps = excluded.run_steps,
         walk_steps = excluded.walk_steps, distance_m = excluded.distance_m,
         step_cal = excluded.step_cal, active_cal = excluded.active_cal, rest_cal = excluded.rest_cal,
         active_min = excluded.active_min, exercise_min = excluded.exercise_min,
         walk_min = excluded.walk_min, run_min = excluded.run_min, other_min = excluded.other_min,
         longest_active_min = excluded.longest_active_min, move_hours = excluded.move_hours,
         move_hours_target = excluded.move_hours_target, floors = excluded.floors,
         floors_target = excluded.floors_target, exercise_min_target = excluded.exercise_min_target,
         active_cal_target = excluded.active_cal_target, score = excluded.score,
         sh_ver = excluded.sh_ver`,
      [
        c.map((r) => r.date),
        c.map((r) => r.partial === 1),
        /* `?? null` throughout, never `|| null`: zero steps on a sick day is a fact and `||` would
           file it as "no reading", which is the difference between a rest day and a dark day. */
        c.map((r) => r.steps ?? null),
        c.map((r) => r.run_steps ?? null),
        c.map((r) => r.walk_steps ?? null),
        c.map((r) => r.distance_m ?? null),
        c.map((r) => r.step_cal ?? null),
        c.map((r) => r.active_cal ?? null),
        c.map((r) => r.rest_cal ?? null),
        c.map((r) => r.active_min ?? null),
        c.map((r) => r.exercise_min ?? null),
        c.map((r) => r.walk_min ?? null),
        c.map((r) => r.run_min ?? null),
        c.map((r) => r.other_min ?? null),
        c.map((r) => r.longest_active_min ?? null),
        c.map((r) => r.move_hours ?? null),
        c.map((r) => r.move_hours_target ?? null),
        c.map((r) => r.floors ?? null),
        c.map((r) => r.floors_target ?? null),
        c.map((r) => r.exercise_min_target ?? null),
        c.map((r) => r.active_cal_target ?? null),
        c.map((r) => r.score ?? null),
        c.map((r) => r.sh_ver ?? null),
      ],
    );
    dailyWritten += c.length;
  }
}

db.close();

// --- swim sessions (session-level, from the already-enriched JSON, not the raw CSV) -------------
swims = JSON.parse(readFileSync(SWIM_JSON_PATH, 'utf8'));
/* `?? null` rather than `|| null` on the two paces. `|| null` maps 0 to null, which is right for a distance and wrong here in
   principle, and more to the point it hides the difference between "not measured" and "measured as zero" on the exact column
   whose ambiguity is being fixed. */
swWritten = await upsertRows('health_swim_session', ['uuid'], swims.filter((s) => s.uuid && s.date).map((s) => ({
  uuid: s.uuid, date: s.date, start_local: s.startLocal ?? null, duration_ms: s.durationMs || null, distance_m: s.distanceM || null,
  pace_per_100m_ms: s.pacePer100mMs ?? null, moving_pace_per_100m_ms: s.movingPacePer100mMs ?? null,
  avg_hr: s.liveHR?.avg ?? s.csvHR?.mean ?? null, total_lengths: s.totalLengths || null,
})));

/* --- every individual length, from swim-laps.json ---------------------------------------------
 *
 * 19,327 of them back to 2018-01-03. Written in CHUNKS rather than one statement per row like every
 * other block in this file, and that is not a style choice: at one round trip per row this is
 * nineteen thousand round trips to Neon, which is minutes of wall clock on a scheduled task that
 * has a whole export to get through. One `unnest` per 1,000 rows makes it twenty.
 *
 * Guarded on the file existing rather than assumed, the same way the sqlite tables above are. An
 * older HealthOS that predates parse-swim-laps.js must not fail the mirror that also carries his
 * weight.
 *
 * THE KEY IS CHECKED HERE, NOT ASSUMED. `swim_session` lost two real sessions to a key that looked
 * sufficient, and the run that lost them reported success. So the distinct-pair count is compared
 * against the row count BEFORE anything is written: if the JSON ever ships two rows for one
 * (session, index), the upsert would silently keep the last one and the destination count would come
 * out short with no explanation. Better to refuse and say which key collided. */
if (existsSync(SWIM_LAPS_PATH)) {
  laps = JSON.parse(readFileSync(SWIM_LAPS_PATH, 'utf8')).filter(
    (l) => l.sessionUuid && l.lengthIndex != null && l.date,
  );
  const keys = new Set(laps.map((l) => `${l.sessionUuid}|${l.lengthIndex}`));
  if (keys.size !== laps.length) {
    throw new Error(
      `swim-laps.json has ${laps.length} usable rows but only ${keys.size} distinct ` +
        `(sessionUuid, lengthIndex) pairs. The key this table is built on is not unique in the ` +
        `source, so ${laps.length - keys.size} ${laps.length - keys.size === 1 ? 'length' : 'lengths'} ` +
        `would be discarded silently. Fix HealthOS/parse-swim-laps.js before mirroring.`,
    );
  }

  const CHUNK = 1000;
  for (let i = 0; i < laps.length; i += CHUNK) {
    const c = laps.slice(i, i + CHUNK);
    await q(
      `insert into health_swim_length (session_uuid, length_index, date, session_start_time,
         session_start_local,
         lengths_in_session, pool_length, duration_ms, stroke_type, stroke_count, rest_after_ms,
         rest_recorded_ms)
       select * from unnest($1::text[], $2::int[], $3::text[], $4::text[], $5::text[], $6::int[],
         $7::int[], $8::int[], $9::text[], $10::int[], $11::int[], $12::int[])
       on conflict (session_uuid, length_index) do update set
         date = excluded.date, session_start_time = excluded.session_start_time,
         session_start_local = excluded.session_start_local,
         lengths_in_session = excluded.lengths_in_session, pool_length = excluded.pool_length,
         duration_ms = excluded.duration_ms, stroke_type = excluded.stroke_type,
         stroke_count = excluded.stroke_count, rest_after_ms = excluded.rest_after_ms,
         rest_recorded_ms = excluded.rest_recorded_ms`,
      [
        c.map((l) => l.sessionUuid),
        c.map((l) => l.lengthIndex),
        c.map((l) => l.date),
        c.map((l) => l.sessionStartTime ?? null),
        c.map((l) => l.sessionStartLocal ?? null),
        c.map((l) => l.lengthsInSession ?? null),
        c.map((l) => l.poolLength ?? null),
        /* `?? null` and not `|| null`, for the reason the two paces below record: a zero rest and an
           unmeasured rest are different facts, and `||` maps the first onto the second. A length
           with no gap after it is the normal case in a continuous swim. */
        c.map((l) => l.durationMs ?? null),
        c.map((l) => l.strokeType ?? null),
        c.map((l) => l.strokeCount ?? null),
        c.map((l) => l.restAfterMs ?? null),
        c.map((l) => l.restRecordedMs ?? null),
      ],
    );
    lapWritten += c.length;
  }
} else {
  console.log('swim-laps.json not on disk yet: run HealthOS/parse-swim-laps.js');
}

// --- the published target ----------------------------------------------------------------
// Not recomputed here. publish-current.mjs derives it from lean mass and this copies the answer,
// so there is exactly one place that knows the formula.
const cur = JSON.parse(readFileSync(CURRENT_JSON_PATH, 'utf8'));
if (cur?.generatedAt && cur?.targets?.protein_g != null) {
  await q(
    `insert into health_target (generated_at, protein_g, protein_floor_g, basis, measured_date, measured_stale, lean_kg, weight_kg)
     values ($1,$2,$3,$4,$5,$6,$7,$8)
     on conflict (generated_at) do update set
       protein_g = excluded.protein_g, protein_floor_g = excluded.protein_floor_g,
       basis = excluded.basis, measured_date = excluded.measured_date,
       measured_stale = excluded.measured_stale, lean_kg = excluded.lean_kg,
       weight_kg = excluded.weight_kg`,
    [
      cur.generatedAt,
      cur.targets.protein_g,
      cur.targets.protein_floor_g ?? null,
      cur.targets.basis ?? null,
      cur.measured?.date ?? null,
      cur.measured?.stale === true,
      cur.body?.lean_kg ?? null,
      cur.body?.weight_kg ?? null,
    ],
  );
  targetWritten = 1;
}

} catch (err) {
  failure = err instanceof Error ? err.message : String(err);
  // the connection may be what failed: the counts and the failure row below go over a new one
  client = await connect();
}

console.log(`${DRY ? '[dry run] ' : ''}body_comp: ${bcWritten} rows (sqlite had ${bodyComp.length})`);
console.log(`${DRY ? '[dry run] ' : ''}watch_session (all training kinds, walking excluded): ${wsWritten} rows (sqlite had ${watchSessions.length})`);
console.log(`${DRY ? '[dry run] ' : ''}recovery: ${recWritten} rows`);
console.log(`${DRY ? '[dry run] ' : ''}swim PBs: ${pbWritten} rows`);
console.log(`${DRY ? '[dry run] ' : ''}session detail: ${detailWritten} rows`);
console.log(`${DRY ? '[dry run] ' : ''}swim_session: ${swWritten} rows (json had ${swims.length})`);
console.log(`${DRY ? '[dry run] ' : ''}swim_length: ${lapWritten} rows (json had ${laps.length})`);
console.log(`${DRY ? '[dry run] ' : ''}daily movement: ${dailyWritten} rows (sqlite had ${dailyRows.length})`);
console.log(`${DRY ? '[dry run] ' : ''}target: ${targetWritten} row from current.json`);

const checks = await Promise.all([
  client.query('select count(*)::int n from health_body_comp'),
  client.query('select count(*)::int n from health_watch_session'),
  client.query('select count(*)::int n from health_swim_session'),
  client.query('select count(*)::int n from health_swim_length'),
  client.query('select count(*)::int n from health_daily'),
]);
console.log('Postgres row counts now:', checks.map((c) => c.rows[0].n));

/* THE COUNT IS A GATE, NOT A LOG LINE. Both failures this mirror has had were visible in these two
   numbers and invisible in every success message: an unrounded 117.5 into an integer column stopped
   it three weeks short after 108 of 151 rows, and a kind rename left 87 sessions duplicated. The
   mirror is a copy of sqlite, so more rows in Postgres than sqlite holds means something is stale
   in there, and fewer means the run did not finish. Only asserted on a real run. */
if (!DRY && !failure) {
  /* body_comp was NOT gated, and it is the table carrying his weight. checks[0] has been printed on
     every run since this file was written and nothing ever compared it: on 2026-09-08 it read 218
     against sqlite's 204 and the run still reported success. His measurements deserve the same gate
     as his sessions, and this is the count that would have named the fourteen duplicates. */
  const pgBody = checks[0].rows[0].n;
  if (pgBody !== bodyComp.length) {
    failure = `mirror disagrees with sqlite: health_body_comp has ${pgBody} rows, sqlite has ${bodyComp.length}. ` +
      (pgBody > bodyComp.length
        ? 'Postgres is holding measurements sqlite no longer has, most likely a reading whose date was corrected upstream while its old row stayed here.'
        : 'The run did not finish writing.');
  }
  const pgWatch = checks[1].rows[0].n;
  if (pgWatch !== watchSessions.length) {
    failure = `mirror disagrees with sqlite: health_watch_session has ${pgWatch} rows, sqlite has ${watchSessions.length}. ` +
      (pgWatch > watchSessions.length
        ? 'Postgres is holding rows sqlite no longer has, so something was renamed or deleted upstream without being deleted here.'
        : 'The run did not finish writing.');
  }
  /* Same gate on the lengths, and it is the one that matters most here: 19,000 rows written in
     chunks is the block in this file most able to stop halfway and still print a friendly line.
     Only asserted when the source file was actually read, because a missing swim-laps.json is a
     skipped block and not a short write. Fewer in Postgres than the JSON holds means the run did
     not finish. MORE means rows are sitting here that the parser no longer produces, which is what
     a regenerated export with a changed uuid would look like, and it is worth being told about
     rather than left to accumulate the way the 87 duplicate sessions did. */
  if (laps.length) {
    const pgLaps = checks[3].rows[0].n;
    if (pgLaps !== laps.length) {
      failure = `mirror disagrees with swim-laps.json: health_swim_length has ${pgLaps} rows, the file has ${laps.length}. ` +
        (pgLaps > laps.length
          ? 'Postgres is holding lengths the parser no longer produces, so a session was re-keyed upstream without the old rows being deleted here.'
          : 'The run did not finish writing.');
    }
  }
  /* Same gate on the daily record. It is the largest table here after the lengths and the one whose
     absence would be least visible: a page that averages steps over a window still renders a
     confident number when a third of the window failed to write. */
  if (dailyRows.length) {
    const pgDaily = checks[4].rows[0].n;
    if (pgDaily !== dailyRows.length) {
      failure = `mirror disagrees with sqlite: health_daily has ${pgDaily} rows, sqlite has ${dailyRows.length}. ` +
        (pgDaily > dailyRows.length
          ? 'Postgres is holding days sqlite no longer has.'
          : 'The run did not finish writing, and every average over a window is now computed on a hole.');
    }
  }
}
if (DRY && before) console.log('Postgres row counts before:', before, '(unchanged, nothing was written)');

/* The run is recorded even when it failed, and especially then: a sync that throws every night is
   the case the page has to be able to see. Not written on a dry run, which is not a sync. */
if (!DRY) {
  await client.query(
    'insert into health_sync (ok, body_rows, watch_rows, swim_rows, length_rows, daily_rows, error) values ($1,$2,$3,$4,$5,$6,$7)',
    [failure == null, bcWritten, wsWritten, swWritten, lapWritten, dailyWritten, failure],
  );
}
await client.end();
if (failure) {
  console.error('sync FAILED:', failure);
  process.exit(1);
}
