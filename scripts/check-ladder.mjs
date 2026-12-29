#!/usr/bin/env node
/**
 * DOES FILLING THE REP RANGE EARN THE NEXT WEIGHT? The daily health sync runs this (HealthOS/sync/run-health-sync.ps1).
 *
 *   node scripts/check-ladder.mjs          every lift, and exit 1 when a step is too big
 *   node scripts/check-ladder.mjs --quiet  only the steps that are too big
 *
 * The rule on /gym/program: all sets at the top of the range, then the next weight up at the bottom of it. That only
 * climbs when the top at the old weight is worth about as much as the bottom at the new one, w * (1 + reps / 30). When
 * it is not, he takes the step, fails it and swings back and forth: it held his overhead press flat from May to August.
 * It depends on the weight he is at now, so it can break with no file edited, which is why it runs every day.
 *
 * It checks the app's own steps against each other. It says nothing about what he can lift. */
import { nextTarget, workWeight } from '../src/lib/gym/next.mts';
import { buildPlan } from '../src/lib/gym/plan.mts';
import { up } from '../src/lib/gym/weights.mts';
import { connect, files, knownOf, siteDay, turnsOf } from './lib/gym-data.mjs';

const quiet = process.argv.includes('--quiet');
const f = files(), sql = connect();
if (!sql) { console.error('check-ladder: no database address, so his weights cannot be read. Not a pass.'); process.exit(2); }
const date = siteDay(), before = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
const [turns, known] = await Promise.all([turnsOf(sql, f.equipment, before, f.program.countFrom), knownOf(sql, f.equipment)]);
const { days, gear } = buildPlan({ ...f, turns, known, reviews: [], date });
const worth = (w, r) => w * (1 + r / 30);

let gaps = 0;
const seen = new Set();
for (const l of Object.values(days).flatMap((d) => d.blocks.flatMap((b) => b.lifts))) {
  const w = l.turns[0] ? workWeight(l.turns[0].sets) : l.target.w;
  if (seen.has(l.id) || l.kind === 'body' || l.seconds || w == null) continue;
  seen.add(l.id);
  const top = nextTarget({ sets: 1, reps: l.reps, kind: l.kind, start: { w, r: l.reps[0] } }, [{ date, sets: [{ w, r: l.reps[1] }] }], date, gear, l.known);
  const n = up(w, l.kind, gear, l.known);
  if (top.move !== 'up' || n <= w) continue;
  const short = worth(n, l.reps[0]) / worth(w, l.reps[1]) - 1;
  /* Up to three in a hundred is about one rep: he can find that on a good morning. */
  const bad = short > 0.03;
  if (bad) gaps++;
  if (bad || !quiet) console.log(`${bad ? 'GAP ' : 'ok  '} ${l.name}: ${w} × ${l.reps[1]}, then ${n} × ${l.reps[0]}${bad ? ` asks for ${(short * 100).toFixed(0)}% more than he showed. Widen the range or use a smaller step.` : ''}`);
}
console.log(gaps ? `check-ladder: ${gaps} step(s) too big.` : `check-ladder: every step can be climbed (${seen.size} lifts).`);
process.exit(gaps ? 1 : 0);
