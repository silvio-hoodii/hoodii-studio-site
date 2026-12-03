#!/usr/bin/env node
/* WHAT HE ACTUALLY DID AGAINST THE PLAN, for the weekly adjustment. Added 2026-12-03 on his words:
 * "for when the next session hits, kind of something analyzing what i end up doing and if the next
 * session needs adjusting".
 *
 * Two halves, at two times:
 *   - EVERY SESSION, in the app: the "Last <day>, instead" line on /gym shows what he swapped or added
 *     the last time he trained that day, and "Same again" puts it in the quick log. No agent needed.
 *   - EVERY SUNDAY, with the Samsung export (the health-sync skill runs this): an agent reads this
 *     report and moves the week toward what he does. A lift done off the card on two or more sessions
 *     is a candidate to add; a slot skipped on two or more of its sessions is a candidate to replace.
 *     That is the evidence the 2026-12-03 rebuild used, made repeatable.
 *
 *   node scripts/gym-review.mjs            # the last 14 days
 *   node scripts/gym-review.mjs --days 28
 *
 * Read-only. Prints; writes nothing. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { neon } from '@neondatabase/serverless';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = fs.readFileSync(path.join(root, '.env.local'), 'utf8');
const url = env.match(/^GYM_DATABASE_URL=["']?([^"'\r\n]+)/m)?.[1];
if (!url) { console.error('GYM_DATABASE_URL missing from .env.local'); process.exit(2); }
const sql = neon(url);
const days = Number(process.argv[process.argv.indexOf('--days') + 1]) || 14;
const program = JSON.parse(fs.readFileSync(path.join(root, 'content/gym/program.json'), 'utf8'));

const rows = await sql`
  select date::text as date, day, exercise_id, exercise_name, weight, reps, off_plan, swapped_from, fill_for
    from gym_set
   where date >= to_char(current_date - ${days}::int, 'YYYY-MM-DD') and day is not null and day <> 'free'
     and (done or coalesce(reps, 0) > 0)
   order by date, logged_at nulls last, id`;
const notes = await sql`
  select date::text as date, day, body from gym_note where date >= to_char(current_date - ${days}::int, 'YYYY-MM-DD') order by id`;

/* Skips only count against the week that was live: a session before the last change to the week was
   offered a different card, so judging it against today's plan would blame him for the old one. */
const weekSince = program.frozen?.changes?.at(-1)?.on ?? '0000';
const sessions = new Map(); // "date day" -> rows
for (const r of rows) {
  const k = `${r.date} ${r.day}`;
  if (!sessions.has(k)) sessions.set(k, []);
  sessions.get(k).push(r);
}

const offCount = new Map(); // id -> {name, sessions:Set, top}
const skipCount = new Map(); // `${day}:${slot}` -> {offered, skipped}
console.log(`GYM REVIEW, last ${days} days: ${sessions.size} sessions
`);
for (const [k, rs] of sessions) {
  const [date, day] = k.split(' ');
  const plan = program.days[day];
  const did = new Set(rs.map((r) => r.exercise_id));
  const swappedFrom = new Set(rs.filter((r) => r.swapped_from).map((r) => r.swapped_from));
  console.log(`== ${date} ${plan?.title ?? day}`);
  if (plan && date >= weekSince) {
    for (const b of plan.blocks) for (const e of b.exercises) {
      const key = `${day}:${e.id}`;
      const s = skipCount.get(key) ?? { name: e.name, day, offered: 0, skipped: 0 };
      s.offered++;
      const done = did.has(e.id) || swappedFrom.has(e.id);
      if (!done) s.skipped++;
      skipCount.set(key, s);
      const sw = rs.find((r) => r.swapped_from === e.id);
      console.log(`   ${done ? (sw ? 'SWAP' : 'done') : 'SKIP'}  ${e.name}${sw ? ` -> ${sw.exercise_name}` : ''}`);
    }
  }
  const off = [...new Map(rs.filter((r) => r.off_plan || r.fill_for).map((r) => [r.exercise_id, r])).values()];
  for (const r of off) {
    const set = rs.filter((x) => x.exercise_id === r.exercise_id);
    const top = set.reduce((a, b) => ((b.weight ?? 0) > (a.weight ?? 0) ? b : a));
    console.log(`   OFF   ${r.exercise_name} ${top.weight ?? ''}x${top.reps ?? ''} (${set.length} sets)`);
    const o = offCount.get(r.exercise_id) ?? { name: r.exercise_name, sessions: new Set(), days: new Set() };
    o.sessions.add(date); o.days.add(day);
    offCount.set(r.exercise_id, o);
  }
  for (const n of notes.filter((n) => n.date === date && n.day === day)) console.log(`   NOTE  ${n.body.replace(/\s+/g, ' ')}`);
}

const add = [...offCount.values()].filter((o) => o.sessions.size >= 2);
const drop = [...skipCount.values()].filter((s) => s.offered >= 2 && s.skipped >= 2);
console.log('\nCANDIDATES TO ADD (done off the card on 2+ sessions):');
for (const o of add) console.log(`   ${o.name}: ${o.sessions.size} sessions, on ${[...o.days].join(', ')}`);
if (!add.length) console.log('   none');
console.log('\nCANDIDATES TO REPLACE (skipped on 2+ of the sessions that offered them):');
for (const s of drop) console.log(`   ${s.name} (${s.day}): skipped ${s.skipped} of ${s.offered}`);
if (!drop.length) console.log('   none');
console.log('\nA candidate is evidence, not a decision: the designer weighs it against his rulings in program.json and docs/agents/gym.md.');
