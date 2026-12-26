#!/usr/bin/env node
/**
 * WHAT HE TAPPED IN A WORKOUT, read before anybody touches /gym again. Read only.
 *
 *   node scripts/gym-taps.mjs                 the newest day: taps a set, and what went wrong
 *   node scripts/gym-taps.mjs 2026-12-28      one day
 *   node scripts/gym-taps.mjs 2026-12-28 --all every tap, in order
 *
 * The taps are written by src/app/gym/use-taps.ts. What to look for: sets that took many taps, taps on nothing (he expected
 * something there), sets fixed or taken back right after saving, and long searches. */
import { connect } from './lib/gym-data.mjs';

const sql = connect();
if (!sql) { console.error('gym-taps: no database address here.'); process.exit(2); }
const day = process.argv.find((a) => /^\d{4}-\d\d-\d\d$/.test(a)) ?? (await sql`select max(date) as d from gym_tap`)[0]?.d;
if (!day) { console.log('gym-taps: no taps yet.'); process.exit(0); }
const taps = (await sql`select taps from gym_tap where date = ${day}`).flatMap((r) => r.taps).sort((a, b) => a.at - b.at);
/* His clock: Peru, UTC-5 all year. */
const clock = (ms) => new Date(ms - 5 * 3600e3).toISOString().slice(11, 19);
if (process.argv.includes('--all')) for (const t of taps) console.log(`${clock(t.at)}  ${(t.lift ?? '').padEnd(26)} ${t.set ?? ' '}  ${t.what}`);

const saves = taps.filter((t) => t.what === 'save set'), cost = [];
let from = 0;
for (const s of saves) { const i = taps.indexOf(s); cost.push({ ...s, n: i - from + 1 }); from = i + 1; }
const nothing = taps.filter((t) => t.what.startsWith('nothing')), undone = taps.filter((t) => t.what === 'Undo' || t.what.startsWith('Delete set')), fixed = taps.filter((t) => t.what === 'save fix');
console.log(`${day}: ${taps.length} taps, ${saves.length} sets saved, ${saves.length ? (cost.reduce((a, c) => a + c.n, 0) / saves.length).toFixed(1) : '-'} taps a set. ${fixed.length} fixed after, ${undone.length} taken back, ${nothing.length} taps on nothing.`);
for (const c of cost.filter((x) => x.n > 5)) console.log(`  ${clock(c.at)}  ${c.lift}, set ${c.set}: ${c.n} taps`);
const where = new Map();
for (const t of nothing) where.set(t.what, (where.get(t.what) ?? 0) + 1);
for (const [w, k] of [...where].sort((a, b) => b[1] - a[1]).slice(0, 8)) console.log(`  ${k} × ${w}`);
