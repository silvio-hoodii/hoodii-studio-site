/* Run: node --experimental-strip-types src/lib/gym/home.test.ts
 * In scripts/verify.mjs. */
import fs from 'node:fs';
import {
  ALL_HOME_MOVES, HOME_ROUTINES, HOME_SECONDS_IDS, READY_SEC,
  homeTarget, isHomeId, phaseNow, toppedOut, workPhases,
} from './home.ts';

let failed = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) return;
  failed++;
  console.error(`FAIL ${name}`, detail ?? '');
}

/* ---- nothing here can touch the gym week ---- */
const ids = ALL_HOME_MOVES.map((m) => m.id);
check('ids unique', new Set(ids).size === ids.length, ids);
check('every id is prefixed away from the programme', ids.every(isHomeId));
const root = new URL('../../../content/gym/', import.meta.url);
for (const f of ['program.json', 'movements.json']) {
  check(`no home id in ${f}`, !/"hm-/.test(fs.readFileSync(new URL(f, root), 'utf8')));
}
/* The readers that decide today's and the last gym session must skip these ids. */
const db = fs.readFileSync(new URL('./db.ts', import.meta.url), 'utf8');
check('db.ts still skips home ids in all its session readers', (db.match(/\$\{NOT_HOME\}/g) ?? []).length >= 4);

/* /gym/log counts home and Stations sets apart from the gym's "+N" (2026-12-20, seen on a scratch branch). */
const log = fs.readFileSync(new URL('./log.ts', import.meta.url), 'utf8');
check('log.ts keeps home sets out of the gym extras', /and not \$\{AWAY\}/.test(log) && /'hm-%'/.test(log));
/* EVERY LIFT PICKER SEARCHES AS HE TYPES (his #108, 2026-12-12: "I need to search fast"). A <datalist> is
   a native list a phone scrolls; the Free tab kept one for eight days after the extra box lost it. */
const client = fs.readFileSync(new URL('../../app/gym/GymClient.tsx', import.meta.url), 'utf8');
check('no <datalist> or list= picker on /gym', !/<datalist\s+id=|\slist=["{]/.test(client));
/* A move counted per pair (dead bug: "right and left together count as 1") is not "each side". */
for (const m of ALL_HOME_MOVES) {
  check(`${m.id} is not both sided and counted as a pair`, !(m.sided && m.how.some((h) => /together count as 1/i.test(h))));
}

/* ---- every move can be done and logged ---- */
for (const m of ALL_HOME_MOVES) {
  check(`${m.id} says how`, m.how.length >= 2);
  check(`${m.id} has a target or a bout`, m.unit === 'trips' ? !!m.bout && !m.range : !!m.range && m.range[0] < m.range[1]);
  check(`${m.id} no calf raise, no jumping (his rulings, his weight)`, !/calf|\bjump (squat|lunge)/i.test(m.name));
}
/* His bench is solid concrete (2026-12-20): nothing fits under it. */
for (const m of ALL_HOME_MOVES) {
  const text = [...m.how, m.easier ?? '', m.harder ?? ''].join(' ');
  check(`${m.id} needs nothing under the bench`, !/(under|below|beneath) the (bench|seat)/i.test(text) && !/copenhagen|inner-thigh/i.test(m.id + m.name));
}
for (const r of HOME_ROUTINES) check(`${r.id} starts lighter`, r.firstWeekRounds < r.rounds);
check('seconds ids', HOME_SECONDS_IDS.includes('hm-plank') && !HOME_SECONDS_IDS.includes('hm-push-up') && !HOME_SECONDS_IDS.includes('hm-stairs'));

/* ---- targets ---- */
const push = ALL_HOME_MOVES.find((m) => m.id === 'hm-push-up')!;
const plank = ALL_HOME_MOVES.find((m) => m.id === 'hm-plank')!;
const stairs = ALL_HOME_MOVES.find((m) => m.id === 'hm-stairs')!;
check('first time starts at the bottom', homeTarget(push, []) === 6);
check('weakest set plus one', homeTarget(push, [10, 9, 8]) === 9);
check('seconds go up by five', homeTarget(plank, [30, 30]) === 35);
check('never over the top', homeTarget(push, [20, 20]) === 15 && homeTarget(plank, [58]) === 60);
check('never under the bottom', homeTarget(push, [2]) === 6);
check('trips have no target', homeTarget(stairs, [6]) === null && !toppedOut(stairs, [9, 9, 9]));
check('harder only when every set is there', toppedOut(push, [15, 15]) && !toppedOut(push, [15, 14]) && !toppedOut(push, [15]));

/* ---- the clock ---- */
const one = workPhases(plank, 30);
check('ready then work', one.length === 2 && one[0]!.sec === READY_SEC && one[1]!.sec === 30);
const side = workPhases(ALL_HOME_MOVES.find((m) => m.id === 'hm-side-plank')!, 20);
check('both sides, equal', side.filter((p) => p.work).length === 2 && side.filter((p) => p.work).every((p) => p.sec === 20));
check('starts on ready', phaseNow(one, 0)?.index === 0 && phaseNow(one, -3)?.index === 0);
check('work right after', phaseNow(one, READY_SEC)?.phase.work === true && phaseNow(one, READY_SEC)?.remaining === 30);
check('never reads 0 while running', phaseNow(one, READY_SEC + 29.9)?.remaining === 1);
check('ends', phaseNow(one, READY_SEC + 30) === null);

if (failed) {
  console.error(`${failed} failed`);
  process.exit(1);
}
console.log('home: all passed');
