#!/usr/bin/env node
/**
 * AFTER EACH WORKOUT, somebody looks at it. His ask, 2026-12-24: "every session or after maybe every session, something
 * could trigger and analyze what happened and then improve for the next time."
 *
 *   node scripts/gym-review.mjs                      every finished workout nobody has looked at yet, or that has a newer
 *                                                    note or other sets since, or that got only the plain line in the last two days
 *   node scripts/gym-review.mjs --dry                the same, printed and not saved
 *   node scripts/gym-review.mjs --facts 2027-01-04   only what happened that day against what was asked, no answer
 *
 * The Windows task HOODII-Gym-Review runs it at 10:30 and 21:45 through HealthOS/sync/gym-review.ps1. It compares the sets
 * with what the page asked, reads his notes of that day, asks `claude -p` (Sonnet, his login, no key, no tools) for one
 * line and at most two small changes of weight or reps, checks the answer (scripts/lib/gym-review-rules.mjs) and saves it
 * in gym_review. /gym shows the line before the next workout and uses the changes the next time he does those lifts.
 * The list of lifts is locked and this cannot touch it. No answer, or a bad one twice: a plain line of facts is saved,
 * so the page never waits on it, and the next run asks again. Three plain lines in a row send one email (mailed_at), because then something is broken. */
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { buildPlan } from '../src/lib/gym/plan.mts';
import { ROTATION } from '../src/lib/gym/rotation.mts';
import { connect, files, knownOf, reviewsOf, siteDay, turnsOf } from './lib/gym-data.mjs';
import { accept, factsOf, plainLine, prompt, tellHim } from './lib/gym-review-rules.mjs';

const args = process.argv.slice(2);
const dry = args.includes('--dry');
const only = args.includes('--facts') ? args[args.indexOf('--facts') + 1] : null;
const sql = connect();
if (!sql) { console.error('gym-review: no database address in .env.local'); process.exit(2); }
const f = files();
const dayAfter = (d) => new Date(Date.parse(`${d}T12:00:00Z`) + 864e5).toISOString().slice(0, 10);

/* The sets of one workout in a few letters: another number, a set more or a set less changes it. */
const SETS = `(select md5(string_agg(concat_ws(':', f.exercise_id, f.set_idx, f.weight, f.reps), ',' order by f.exercise_id, f.set_idx))
  from gym_set f where f.date = s.date and f.day = s.day and f.reps > 0)`;
/* Finished by him, or left alone for three hours. */
const todo = only
  ? await sql`select date, day from gym_session where date = ${only} and day = any(${[...ROTATION]})`
  : await sql`
    select * from (
      select s.date, s.day, s.finished_at,
             (select count(*)::int from gym_set g where g.date = s.date and g.day = s.day and g.reps > 0) as sets,
             (select max(g.logged_at) from gym_set g where g.date = s.date and g.day = s.day) as last, ${sql.unsafe(SETS)} as seen
        from gym_session s
       where s.day = any(${[...ROTATION]}) and s.date >= ${f.program.countFrom}
         and not exists (select 1 from gym_review r where r.date = s.date and r.day = s.day
               and (r.written_by <> 'plain' or r.created_at < now() - interval '2 days')
               and not exists (select 1 from gym_note n where n.date = r.date and n.created_at > r.updated_at)
               and (r.seen is null or r.seen = ${sql.unsafe(SETS)} or r.created_at < now() - interval '4 days'))) t
     where sets > 0 and (finished_at is not null or last < now() - interval '3 hours')
     order by date limit 4`;
if (!todo.length) { console.log('gym-review: no new workout.'); process.exit(0); }

for (const w of todo) {
  const date = String(w.date).slice(0, 10), after = dayAfter(date);
  const [before, now, known, reviews, rows, notes] = await Promise.all([
    turnsOf(sql, f.equipment.since, date), turnsOf(sql, f.equipment.since, after), knownOf(sql, f.equipment.since), reviewsOf(sql, date),
    sql`select exercise_id, exercise_name, set_idx, weight, reps, swapped_from, logged_at from gym_set where date = ${date} and day = ${w.day} and reps > 0 order by coalesce(tapped_at, logged_at), set_idx`,
    sql`select body from gym_note where date = ${date} order by id`,
  ]);
  const plan = (turns, d) => buildPlan({ ...f, turns, known, reviews, date: d });
  const asked = plan(before, date), next = plan(now, after);
  const times = rows.map((r) => new Date(r.logged_at).getTime()).filter(Number.isFinite);
  const facts = factsOf({
    asked: asked.days[w.day], next: next.days[w.day], gear: asked.gear, date,
    minutes: times.length > 1 ? Math.round((Math.max(...times) - Math.min(...times)) / 60000) : null,
    sets: rows.map((r) => ({ id: r.exercise_id, name: r.exercise_name ?? r.exercise_id, instead: r.swapped_from, w: r.weight == null ? null : Number(r.weight), r: Number(r.reps) })),
    notes: notes.map((n) => String(n.body).slice(0, 600)),
  });
  if (only) { console.log(JSON.stringify(facts, null, 1)); continue; }

  let got = null;
  for (let i = 0; i < 2 && !got?.ok; i++) {
    const r = spawnSync('claude -p --model sonnet --tools "" --setting-sources "" --no-session-persistence --output-format text',
      { input: prompt(facts, got?.why), encoding: 'utf8', shell: true, cwd: tmpdir(), timeout: 240000, maxBuffer: 1 << 22 });
    got = r.status === 0 ? accept(r.stdout, facts) : { ok: false, why: `claude ended with ${r.status}: ${(r.stderr || r.stdout || '').trim().slice(0, 200)}` };
    if (!got.ok) console.log(`gym-review: ${date} answer ${i + 1} refused: ${got.why}`);
  }
  const by = got?.ok ? 'agent' : 'plain', line = got?.ok ? got.line : plainLine(facts), adjust = got?.ok ? got.adjust : [];
  console.log(`gym-review: ${date} ${facts.workout} (${by}) "${line}"${adjust.length ? ` changes ${JSON.stringify(adjust)}` : ''}`);
  if (dry) continue;
  await sql`insert into gym_review (date, day, line, adjust, written_by, seen) values (${date}, ${w.day}, ${line}, ${JSON.stringify(adjust)}::jsonb, ${by}, ${w.seen})
    on conflict (date, day) do update set line = excluded.line, adjust = excluded.adjust, written_by = excluded.written_by, seen = excluded.seen, updated_at = now()`;
  if (by === 'plain') {
    const last = await sql`select id, written_by, mailed_at from gym_review order by date desc, id desc limit 40`;
    const run = last.slice(0, last.findIndex((x) => x.written_by !== 'plain') < 0 ? last.length : last.findIndex((x) => x.written_by !== 'plain'));
    if (tellHim(run)) {
      execFileSync(process.execPath, ['C:/Users/sneyr/Desktop/HOODII/StudioOS/pipeline/outreach/send-email.mjs', '--to', 'silvio@hoodii.studio', '--subject', 'Gym: the look after each workout stopped',
        '--body', 'The last three workouts were saved and the weights still move, but nobody read your notes: the review job got no answer three times in a row. Log: C:/Users/sneyr/Desktop/HOODII/HealthOS/sync/logs (gym-review files).'], { stdio: 'inherit' });
      await sql`update gym_review set mailed_at = now() where id = ${run[0].id}`;
    }
  }
}
console.log(`gym-review: done, ${siteDay()}.`);
