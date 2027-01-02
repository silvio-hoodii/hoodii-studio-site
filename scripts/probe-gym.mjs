#!/usr/bin/env node
/**
 * PRESSES THE BUTTONS ON /gym, on a screen the size of his phone, with real touches. In scripts/verify.mjs.
 *
 *   node scripts/probe-gym.mjs                          on the last build: starts `next start` itself, runs everything
 *   node scripts/probe-gym.mjs --only "swap"            the tests whose name says it
 *   node scripts/probe-gym.mjs --shots <folder>         and leaves a picture of each one
 *
 * NOTHING IT DOES CAN REACH HIS LOG, twice over: the page it opens reads a made-up database on this computer
 * (GYM_SQL_ENDPOINT, src/lib/gym/db.ts), and every write is caught in the browser before it leaves. That also makes the
 * screen the same on every run, whatever he trained today. The writes themselves were tried on a scratch copy of the
 * real database (docs/agents/gym.md, "Real saves").
 *
 * Every test here is something that failed him once or that would lose a set. The note it answers is in its name.
 * scripts/lint-probe-routes.mjs reads WRITE_ROUTES: a new write route has to be named here. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { answers, freePort, killTree, phone, sleep } from './lib/phone.mjs';

const WRITE_ROUTES = [
  '/gym/api/set',
  '/gym/api/finish',
  '/gym/api/note',
  '/gym/api/taps',
];
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const ONLY = arg('--only'), SHOTS = arg('--shots'), PART = arg('--part');
/* Three phones at once, each with its own server and its own made-up database: a third of the wait. */
if (!PART && !ONLY) {
  const run = (i) => new Promise((done) => {
    const c = spawn(process.execPath, [process.argv[1], '--part', String(i), ...(SHOTS ? ['--shots', SHOTS] : [])], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; });
    c.on('close', (code) => done({ code, out }));
  });
  const parts = await Promise.all([0, 1, 2].map(run));
  for (const x of parts) process.stdout.write(x.out);
  const sum = (re) => parts.reduce((a, x) => a + Number(x.out.match(re)?.[1] ?? 0), 0);
  console.log(`all: ${sum(/(\d+) ran/)} ran, ${sum(/ran, (\d+) failed/)} failed`);
  process.exit(parts.some((x) => x.code !== 0) ? 1 : 0);
}
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const program = JSON.parse(readFileSync('content/gym/program.json', 'utf8'));
const lifts = (d) => program.days[d].blocks.flatMap((b) => b.exercises);
/* The day the page writes under: the site's clock, UTC-6 (src/lib/day.ts). */
const DATE = new Date(Date.now() - 6 * 3600e3).toISOString().slice(0, 10);
const daysAgo = (n) => new Date(Date.parse(`${DATE}T12:00:00Z`) - n * 864e5).toISOString().slice(0, 10);

/* ---- the made-up database: empty unless a test puts rows in it ---- */
const T = { text: 25, bool: 16, int: 23, real: 700, time: 1184, json: 114 };
let db;
const emptyDb = () => ({ saved: [], turns: [], workouts: [], ended: [], reviews: [], known: [], log: [], logSets: [], notes: [], down: false });
const reset = () => { db = emptyDb(); };
reset();
const table = (cols, rows) => ({
  command: 'SELECT', rowCount: rows.length, rowAsArray: true, fields: Object.entries(cols).map(([name, t]) => ({ name, dataTypeID: T[t], tableID: 0, columnID: 0, dataTypeSize: -1, dataTypeModifier: -1, format: 'text' })),
  rows: rows.map((r) => Object.entries(cols).map(([c, t]) => (r[c] == null ? null : t === 'json' ? JSON.stringify(r[c]) : t === 'bool' ? (r[c] ? 't' : 'f') : String(r[c])))),
});
function answer(q) {
  if (/dense_rank/.test(q)) return table({ exercise_id: 'text', date: 'text', sets: 'json' }, db.turns);
  if (/json_agg\(distinct weight\)/.test(q)) return table({ exercise_id: 'text', w: 'json' }, db.known);
  if (/from gym_review/.test(q)) return table({ date: 'text', day: 'text', line: 'text', adjust: 'json' }, db.reviews);
  if (/swapped_from, day, coalesce\(tapped_at/.test(q)) return table({ exercise_id: 'text', exercise_name: 'text', set_idx: 'int', weight: 'real', reps: 'real', done: 'bool', swapped_from: 'text', day: 'text', at: 'time' }, db.saved);
  if (/s\.day = any\(/.test(q)) return table({ date: 'text', day: 'text', ended: 'bool', sets: 'int' }, db.workouts);
  if (/with app as/.test(q)) return table({ date: 'text', day: 'text', day_title: 'text', minutes: 'int', has_app: 'bool', total: 'int' }, db.log.map((r) => ({ ...r, total: db.log.length })));
  if (/weight, reps, estimated/.test(q)) return table({ date: 'text', exercise_id: 'text', exercise_name: 'text', weight: 'real', reps: 'real', estimated: 'bool' }, db.logSets);
  if (/select date, body from gym_note/.test(q)) return table({ date: 'text', body: 'text' }, db.notes);
  if (/finished_at is not null/.test(q) && /gym_session/.test(q) && !/started_at </.test(q)) return table({ day: 'text', status: 'text' }, db.ended);
  return table({ none: 'text' }, []);
}
const pretend = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    if (db.down) { res.writeHead(500); res.end('{"message":"the made-up database is down"}'); return; }
    const j = JSON.parse(body);
    const out = j.queries ? { results: j.queries.map((x) => answer(x.query)) } : answer(j.query);
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(out));
  });
});
await new Promise((r) => pretend.listen(0, '127.0.0.1', r));

const port = await freePort();
const URL_ = `http://localhost:${port}`;
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--port', String(port)], {
  stdio: ['ignore', 'ignore', 'pipe'],
  env: { ...process.env, GYM_SQL_ENDPOINT: `http://127.0.0.1:${pretend.address().port}/sql`, KITCHEN_SESSION_SECRET: 'probe', GYM_DATABASE_URL: 'postgresql://nobody:none@pretend.invalid/none', KITCHEN_DATABASE_URL: 'postgresql://nobody:none@pretend.invalid/none' },
});
let serverSaid = '';
server.stderr.on('data', (d) => { serverSaid += d; });

/* ---- the fake server's answers to writes ---- */
let posts = [], taps = [], mode = 'ok', held = null, unlocked = false, signedIn = true;
const catchWrites = (p) => p.intercept('*/api/*', async ({ url, body }) => {
  const path = new URL(url).pathname;
  if (path === '/api/unlock') { unlocked = true; mode = 'ok'; return { status: 200, body: { ok: true } }; }
  if (!WRITE_ROUTES.includes(path)) return 'pass';
  if (path === '/gym/api/taps') { taps.push(...body.taps); return mode === 'offline' ? 'offline' : { status: 200, body: { ok: true } }; }
  posts.push({ path, body, mode });
  if (mode === 'offline') return 'offline';
  if (mode === 'locked') return { status: 401, body: { ok: false } };
  if (mode === 'taken') return { status: 409, body: { ok: false, held } };
  if (mode === 'slow') await sleep(700);
  return { status: 200, body: { ok: true } };
});
const sets = () => posts.filter((x) => x.path === '/gym/api/set');
const landed = () => sets().filter((x) => x.mode === 'ok' || x.mode === 'slow');

let p;
/** A fresh phone: nothing kept on it, and the made-up database as the test left it. */
async function fresh(path = '/gym') {
  posts = []; taps = []; mode = 'ok'; held = null; unlocked = false; p.errors.length = 0;
  await p.open(`${URL_}/manifest.webmanifest`);
  await p.eval('localStorage.clear(); sessionStorage.clear(); 1');
  await p.cookie(URL_, 'kos', signedIn ? 'probe' : 'nobody');
  await p.open(URL_ + path);
}
/* The panel holds one set. A lift is a line of the list; its saved sets are buttons in the panel. */
const setBtn = (id, n) => `[data-set="${id}:${n}"]`;
const line = (id) => p.text(`[data-row="${id}"]`);
const doneOn = (id) => p.eval(`Number(document.querySelector('[data-row="${id}"]')?.dataset.done ?? 0)`);
const panel = async () => { await p.until("!document.querySelector('.gym-save.ok')", 'the button is yellow again'); return p.text('.gym-card'); };
const SAVE = '[data-next]';
const pick = async (id) => { if (!(await p.eval(`document.querySelector('[data-row="${id}"]')?.getAttribute('aria-current') === 'true'`))) await p.tap(`[data-row="${id}"]`); };
/** One set of a lift, as the panel says it. */
const log = async (id) => { await pick(id); await p.tap(SAVE); await sleep(900); };
const type = async (what, digits) => { await p.tap(`[data-num="${what}"] .gym-val`); for (const k of String(digits)) await p.tap(`[data-key="${k}"]`); };
/** Minus or plus until the box says it, as he would. Gives back how many taps that was. */
const to = async (what, n) => { let k = 0; for (; k < 12 && (await value(what)) !== String(n); k++) await p.tap(`[data-num="${what}"] .gym-key:${n < Number(await value(what)) ? 'first' : 'last'}-child`); assert.equal(await value(what), String(n)); return k; };
const value = (what) => p.eval(`document.querySelector('[data-num="${what}"] strong')?.innerText ?? null`);
const landedOnce = (n) => p.until('1', 'x').then(async () => { for (let i = 0; i < 60 && landed().length < n; i++) await sleep(50); assert.ok(landed().length >= n, `${landed().length} of ${n} sets reached the server`); });
const [squat, raise] = lifts('w1'), row = lifts('w1')[2], carry = lifts('w2').at(-1);
/** Presses the big button until the workout is over. The page ignores a second press within a second, on purpose. */
async function doAll(max = 40) {
  let n = 0;
  while (n < max && (await p.eval("!!document.querySelector('[data-next]')"))) { await p.tap('[data-next]'); n++; await sleep(860); }
  return n;
}

/* Three runs of a hundred, one on each phone (they sit next to each other in the list on purpose). */
const anywhere = async (start) => {
    let seed = start; const rnd = (k) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % k; };
    await fresh(); let saved = 0;
    for (let i = 0; i < 100; i++) {
      if (!(await p.eval("!!document.querySelector('.gym-card')"))) break; /* every set is done */
      const at = await p.eval(`(() => { const all = [...document.querySelectorAll('.gym-card button, .gym-row')].filter((e) => !e.disabled && !/Finish/.test(e.innerText) && !/How to|Swap/.test(e.innerText)); const big = document.querySelector('[data-next]'); const e = ${rnd(4) === 0} && big ? big : all[${rnd(1e6)} % all.length]; const v = (w) => document.querySelector('[data-num="' + w + '"] strong')?.innerText ?? null; const s = { save: e === big, lift: document.querySelector('.gym-card').dataset.lift, n: Number(document.querySelector('.gym-card').dataset.n), w: v('w'), r: v('r') }; e.click(); return s; })()`);
      if (!at.save) continue;
      const before = saved; for (let k = 0; k < 12 && sets().filter((x) => x.body.done).length === before; k++) await sleep(25);
      const now = sets().filter((x) => x.body.done); if (now.length === before) continue; saved = now.length;
      const b = now.at(-1).body; assert.deepEqual([b.exerciseId, b.setIdx, b.weight == null ? null : String(b.weight), String(b.reps)], [at.lift, at.n, at.w, at.r], `tap ${i}`);
      await p.eval('new Promise((r) => setTimeout(r, 950))');
    }
    assert.ok(saved > 8, `${saved} sets saved`); assert.deepEqual(p.errors, []);
    /* And the server's copy, put on another phone, is the same list. */
    const lines = () => p.eval("[...document.querySelectorAll('[data-row]')].map((e) => e.dataset.done).join()"), here = await lines(), last = new Map();
    for (const x of sets()) last.set(`${x.body.exerciseId}:${x.body.setIdx}`, x.body);
    db.saved = [...last.values()].map((b) => ({ exercise_id: b.exerciseId, exercise_name: b.exerciseName, set_idx: b.setIdx, weight: b.weight, reps: b.reps, done: b.done, swapped_from: b.swappedFrom, day: 'w1', at: b.loggedAt })); db.workouts = [{ date: DATE, day: 'w1', ended: false, sets: 9 }];
    await fresh(); assert.equal(await lines(), here);
};
const tests = {
  async 'the first screen: one list, the first lift open, its numbers named, and the button in sight'() {
    await fresh();
    assert.equal(await p.text('h1'), program.days.w1.title);
    assert.equal(await p.eval("document.querySelectorAll('[data-row]').length"), 8);
    assert.equal(await p.eval("document.querySelectorAll('[data-row][aria-current]').length"), 1);
    assert.match(await line(row.id), new RegExp(`^${row.name} 3 sets, ${row.start.w} kg × ${row.start.r} reps`));
    const c = await panel();
    assert.match(c, new RegExp(`^${squat.name} `)); assert.match(c, new RegExp(`Weight, bar included Each side: .* ${squat.start.w} kg`)); assert.match(c, new RegExp(` Reps − to ${squat.start.r - 1} ${squat.start.r} \\+ to ${squat.start.r + 1} Log set 1 ${squat.name}, ${squat.start.w} kg × ${squat.start.r} After this: ${raise.name.toLowerCase()}, right away`));
    const seen = await p.eval("(() => { const b = document.querySelector('[data-next]').getBoundingClientRect(); return b.bottom <= innerHeight && scrollY === 0; })()"); assert.ok(seen, 'the yellow button is on the first screen');
    assert.equal(await p.eval("[...document.querySelectorAll('.primary')].filter((e) => e.offsetParent).length"), 1, 'one yellow button and no more');
    assert.deepEqual(p.errors, []);
  },
  async 'one tap is one set, saved with everything in it'() {
    await fresh();
    await p.tap(SAVE); await landedOnce(1);
    const { loggedAt, ifEmptyAt, sentAt, ...b } = sets()[0].body;
    assert.ok(Date.parse(ifEmptyAt) <= Date.parse(loggedAt), 'and since when this page saw it empty');
    assert.deepEqual(b, { date: DATE, day: 'w1', dayTitle: program.days.w1.title, exerciseId: squat.id, exerciseName: squat.name, setIdx: 1, weight: squat.start.w, reps: squat.start.r, done: true, swappedFrom: null, suggW: squat.start.w, suggR: squat.start.r });
    assert.ok(Math.abs(Date.now() - Date.parse(loggedAt)) < 20000);
    assert.equal(sets().length, 1);
    await p.until("document.querySelector('.gym-saved')?.innerText.includes('Saved: ')", 'it says saved');
    assert.match(await panel(), new RegExp(`^${raise.name} .*Log set 1`), 'the partner comes next, with no rest'); assert.ok(!(await panel()).includes('Rest before'));
  },
  async 'rest runs after both, and goes on after the page is opened again'() {
    await fresh();
    await log(squat.id); await p.tap(SAVE);
    assert.match(await panel(), new RegExp(`^${squat.name} .*Log set 2 .*Rest before set 2 (2:00|1:5\\d) `));
    await p.reload();
    assert.match(await panel(), /Rest before set 2 (2:00|1:\d\d)/);
    assert.deepEqual([await doneOn(squat.id), await doneOn(raise.id)], [1, 1]);
  },
  async 'the whole workout with one button: 24 sets in order, then Finish, then the summary'() {
    await fresh();
    assert.equal(await doAll(), 24);
    const want = program.days.w1.blocks.flatMap((b) => [1, 2, 3].flatMap((i) => b.exercises.map((e) => `${e.id}:${i}`)));
    assert.deepEqual(sets().map((x) => `${x.body.exerciseId}:${x.body.setIdx}`), want);
    assert.match(await p.text('.gym-count'), /24 of 24 sets/);
    await p.tap({ text: 'Every set is done. Finish' });
    await p.until("document.querySelector('.gym-sum')", 'the summary');
    for (let i = 0; i < 40 && !posts.some((x) => x.path === '/gym/api/finish'); i++) await sleep(50);
    const { pressedAt, ...fin } = posts.at(-1).body; assert.equal(posts.at(-1).path, '/gym/api/finish'); assert.deepEqual(fin, { date: DATE, day: 'w1', status: 'finished' });
    assert.ok(Date.parse(pressedAt) > Date.parse(landed().at(-1).body.loggedAt), 'it says when he pressed it, after his last set');
    assert.equal(await p.eval("document.querySelectorAll('.gym-sum-row').length"), 8);
    assert.match(await p.text('.gym-next'), new RegExp(program.days.w2.title));
    assert.match(await p.text('.gym-sum'), new RegExp(`Next time ${squat.start.w} × ${squat.start.r + 1}`));
  },
  async 'a double tap on the big button is one set'() {
    await fresh();
    await p.tap('[data-next]'); await p.tap('[data-next]'); await sleep(200);
    assert.equal(new Set(sets().map((x) => x.body.exerciseId)).size, 1);
  },
  async 'different reps: the number beside it, then save'() {
    await fresh();
    await to('r', squat.start.r - 2); assert.equal(sets().length, 0, 'nothing is saved by choosing'); await p.tap(SAVE); await landedOnce(1); await sleep(700);
    assert.deepEqual([sets().length, landed()[0].body.setIdx, landed()[0].body.weight, landed()[0].body.reps], [1, 1, squat.start.w, squat.start.r - 2]);
    await pick(squat.id); assert.equal(await value('r'), String(squat.start.r - 2), 'and the next set starts from what he did');
  },
  async 'a different weight, beside it or typed, stays for the next sets'() {
    await fresh(); await pick(raise.id); await pick(squat.id);
    await to('w', squat.start.w + 5); await log(squat.id); await landedOnce(1);
    assert.equal(landed()[0].body.weight, squat.start.w + 5);
    assert.match(await panel(), new RegExp(`^${squat.name} `), 'he went past the partner, so it stays on this lift');
    await type('w', '82.5'); await p.tap(SAVE); await landedOnce(2); await sleep(860);
    assert.deepEqual([landed()[1].body.setIdx, landed()[1].body.weight], [2, 82.5]);
    await p.tap(SAVE); await landedOnce(3); assert.deepEqual([landed()[2].body.setIdx, landed()[2].body.weight], [3, 82.5]);
    assert.equal(sets().length, 3, 'three sets, three sends: nothing was saved and then corrected');
  },
  async 'typed and left: the number stays, and nothing is saved'() {
    await fresh();
    await type('w', '75'); await p.tap('[data-num="r"] .gym-val'); assert.equal(await value('w'), '75'); await p.tap('[data-key="9"]');
    await pick(row.id); await pick(squat.id); assert.deepEqual([await value('w'), await value('r')], ['75', '9']); assert.equal(sets().length, 0);
    await type('w', '1'); await p.tap('[data-key="back"]'); await p.tap(SAVE); await landedOnce(1);
    assert.deepEqual([landed()[0].body.weight, landed()[0].body.reps], [75, 9]);
  },
  async 'undo takes the set back, on the server too, and he is on it again'() {
    await fresh();
    await p.tap(SAVE); await p.tap({ text: 'Undo' }); await landedOnce(2);
    const last = landed().at(-1).body;
    assert.deepEqual([last.exerciseId, last.setIdx, last.done, last.reps, last.weight], [squat.id, 1, false, null, null]);
    assert.match(await panel(), new RegExp(`^${squat.name} .*Log set 1`));
    await p.reload(); assert.equal(await doneOn(squat.id), 0, 'and it stays back after opening the page again');
  },
  async 'a saved set: tap it, fix it, or delete it'() {
    await fresh(); await log(squat.id); await log(squat.id); await landedOnce(2);
    await p.tap(setBtn(squat.id, 1)); assert.match(await panel(), /Fixing set 1 Cancel .* Save set 1 .* Delete set 1/);
    await type('r', '5'); await p.tap(SAVE); await landedOnce(3); await sleep(860);
    assert.deepEqual([landed()[2].body.setIdx, landed()[2].body.weight, landed()[2].body.reps], [1, squat.start.w, 5]);
    assert.match(await panel(), /Log set 3/, 'back on the next set');
    await p.tap(setBtn(squat.id, 1)); await p.tap({ text: 'Cancel' }); assert.equal(landed().length, 3);
    await p.tap(setBtn(squat.id, 1)); await p.tap({ text: 'Delete set 1' }); await landedOnce(4);
    assert.deepEqual([landed()[3].body.setIdx, landed()[3].body.done], [1, false]); assert.match(await panel(), /Log set 1/, 'the empty one is next'); assert.equal(await doneOn(squat.id), 1);
  },
  async 'finding a lift: his words of December 26, one at a time, with the keyboard up, and by part of the body'() {
    await fresh(); await p.tap({ text: 'Add an exercise' }); await p.tap('#gym-find');
    /* the keyboard of his phone takes about 300 of the 671 */
    await p.send('Emulation.setDeviceMetricsOverride', { width: 384, height: 371, deviceScaleFactor: 2, mobile: true });
    const there = (id) => p.eval(`!!document.querySelector('[data-hit="${id}"]')`), type_ = async (q) => { await p.eval("(() => { const e = document.querySelector('#gym-find'); e.focus(); e.select(); })()"); await p.type(q); await sleep(120); };
    try {
      for (const q of ['seated', 'shoulder', 'press', 'dumbbell', 'seated shoulder press', 'seate dhosulder press']) { await type_(q); assert.ok(await there('db-seated-ohp'), `${q} finds the dumbbells`); }
      for (const q of ['seated', 'shoulder', 'press', 'machine', 'seated shoulder press', 'seate dhosulder press']) { await type_(q); assert.ok(await there('machine-shoulder-press'), `${q} finds the machine`); }
      const seen = await p.eval("[...document.querySelectorAll('.gym-hits button')].filter((e) => { const b = e.getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight; }).length");
      assert.ok(seen >= 3, `answers in sight above the keyboard: ${seen}`);
    } finally { await p.send('Emulation.setDeviceMetricsOverride', { width: 384, height: 671, deviceScaleFactor: 2, mobile: true }); }
    await type_(' '); await p.tap({ text: 'Shoulders' }); assert.ok(await there('machine-shoulder-press')); await p.eval(`document.querySelector('[data-hit="machine-shoulder-press"]').scrollIntoView({ block: 'center' })`); await sleep(200); await p.tap('[data-hit="machine-shoulder-press"]');
    assert.match(await panel(), /^Machine shoulder press /);
  },
  async 'December 26 again: passes over the plank, adds a lift, logs its three sets at once, and goes forward'() {
    /* The plank and the hip thrust of that day are no pair any more: the squat and its raise stand in for them, in the same places. */
    await fresh(); const [thrust, plank, press] = lifts('w1'); await pick(thrust.id);
    assert.equal(await p.eval("document.querySelector('.gym-card').dataset.lift"), thrust.id);
    await type('w', '60'); await p.tap(SAVE); await sleep(1000); /* now the plank is open, with no set */
    await p.tap({ text: 'Add an exercise' }); await p.tap('#gym-find');
    /* his keyboard keeps the word open until he taps an answer, and he has scrolled the answers a little */
    await p.send('Input.imeSetComposition', { text: 'hammer', selectionStart: 6, selectionEnd: 6 }); await sleep(500);
    await p.eval("document.querySelector('.gym-sheet').scrollBy(0, 90)"); await sleep(100);
    await p.tap('[data-hit="db-hammer-curl"]'); assert.equal(await p.eval("document.querySelector('.gym-card')?.dataset.lift"), 'db-hammer-curl', 'the first tap on an answer counts');
    const n = sets().length; if ((await value('w')) == null || (await value('w')) === '') await type('w', '20');
    for (let i = 0; i < 3; i++) { await p.tap(SAVE); await sleep(450); }
    assert.equal(sets().length, n + 3, 'three quick taps are three sets'); await sleep(900);
    assert.notEqual(await p.eval("document.querySelector('.gym-card').dataset.lift"), plank.id, 'the plank is not put back in front of him');
    await pick(press.id); await p.tap({ text: 'Swap', in: '.gym-card' }); const others_ = await p.eval("document.querySelectorAll('.gym-sheet .gym-hits button').length");
    assert.ok(others_ >= 5, `a taken bench: ${others_} others to tap without typing`); await p.key('Escape');
    await pick(plank.id); assert.match(await panel(), /^Lateral raise Stay at the squat rack/);
  },
  async 'the button never moves under his thumb, and says Saved right there'() {
    const at = () => p.eval("(() => { const b = document.querySelector('.gym-save').getBoundingClientRect(); return [Math.round(b.top), Math.round(b.bottom)]; })()");
    await fresh(); await pick(row.id); await sleep(700); const [top, bottom] = await at();
    await p.tap(SAVE); assert.equal(await p.text('.gym-save'), '✓ Saved'); await p.tap(SAVE); await sleep(950); assert.equal(sets().length, 1, 'a second press while it says Saved is not another set');
    await pick(row.id); await sleep(700); assert.deepEqual(await at(), [top, bottom], 'back on the first lift');
    await p.tap(setBtn(row.id, 1)); await sleep(150); assert.deepEqual(await at(), [top, bottom], 'and while a set is fixed');
    const cut = await p.eval("[...document.querySelectorAll('.gym-cut')][0].getBoundingClientRect().top"); assert.ok(cut > bottom + 8, 'Delete is never where the yellow button was');
    await p.tap({ text: 'Delete set 1' }); await landedOnce(2); await p.tap({ text: 'Undo' }); await landedOnce(3); const b = landed()[2].body;
    assert.deepEqual([b.exerciseId, b.setIdx, b.weight, b.reps, b.done], [row.id, 1, row.start.w, row.start.r, true], 'a deleted set comes back whole');
  },
  async 'what is typed and is not a number is never saved as the old one'() {
    await fresh(); await type('w', '2000'); assert.equal(await p.eval("document.querySelector('[data-next]').disabled"), true); await p.tap({ text: 'Done' });
    assert.equal(await p.eval("!!document.querySelector('.gym-pad')"), false); assert.equal(await value('w'), String(squat.start.w)); assert.match(await p.text('.gym-save'), new RegExp(`${squat.start.w} kg`));
    await to('r', squat.start.r - 1); await p.tap(SAVE); await p.tap({ text: 'Undo' }); assert.equal(await value('r'), String(squat.start.r - 1), 'taking a set back keeps its numbers in the boxes');
  },
  async 'swap in one tap, with its own weight (notes 125 and 103)'() {
    await fresh(); await log(squat.id); await pick(squat.id);
    await p.tap({ text: 'Swap', in: '.gym-card' }); await p.tap('[data-pick="backup"]');
    assert.match(await panel(), new RegExp(`^${squat.backup.name} .*Instead of ${squat.name.toLowerCase()}.*Weight on each side .*${squat.backup.start.w} kg`));
    assert.equal(await doneOn(squat.id), 1, 'the set done before the swap is still there');
    await log(squat.id); await landedOnce(2);
    const b = landed().at(-1).body;
    assert.deepEqual([b.exerciseId, b.setIdx, b.swappedFrom, b.weight, b.reps], [squat.backup.id, 2, squat.id, squat.backup.start.w, squat.backup.start.r]);
    await p.reload(); assert.match(await line(squat.id), new RegExp(squat.backup.name), 'the swap is still there after opening the page again');
    await pick(squat.id); await p.tap({ text: 'Swap', in: '.gym-card' }); await p.tap('[data-pick="plan"]');
    assert.match(await panel(), new RegExp(`^${squat.name} `)); assert.equal(await value('w'), String(squat.start.w));
  },
  async 'swap to anything by typing, with the weight from the last time (notes 108 and 124)'() {
    /* A lift outside the program: one of the program shows the program's weight. */
    db.turns = [{ exercise_id: 'seated-cable-row', date: '2026-12-24', sets: [[100, 5], [100, 4], [100, 4]] }];
    await fresh();
    await p.tap({ text: 'Swap', in: '.gym-card' });
    await p.tap('#gym-find'); await p.type('cable row');
    assert.match(await p.text('[data-hit="seated-cable-row"]'), /100 kg × 5/);
    await p.tap('[data-hit="seated-cable-row"]'); await p.tap(SAVE); await landedOnce(1);
    assert.deepEqual([landed()[0].body.exerciseId, landed()[0].body.weight, landed()[0].body.swappedFrom], ['seated-cable-row', 100, squat.id]);
  },
  async 'a lift of today found in the search leads to its line, not to a second copy'() {
    await fresh();
    await p.tap({ text: 'Swap', in: '.gym-card' });
    await p.tap('#gym-find'); await p.type('leg press'); assert.match(await p.text('[data-hit="leg-press"]'), /in the list today/);
    await p.tap('[data-hit="leg-press"]'); assert.match(await panel(), /^Leg press /);
  },
  async 'a lift nobody listed goes in with the name he typed, and asks for its weight first'() {
    await fresh();
    await p.tap({ text: 'Swap', in: '.gym-card' });
    await p.tap('#gym-find'); await p.type('Zercher thing'); await p.tap('[data-hit="own"]');
    await p.tap(SAVE); assert.equal(sets().length, 0); assert.ok(await p.eval("!!document.querySelector('.gym-pad')"), 'the keys open');
    await p.tap('[data-key="4"]'); await p.tap('[data-key="5"]'); await p.tap(SAVE); await landedOnce(1);
    assert.deepEqual([landed()[0].body.exerciseId, landed()[0].body.exerciseName, landed()[0].body.weight, sets().length], ['own-zercher-thing', 'Zercher thing', 45, 1]);
  },
  async 'the same lift twice in a day: the second time never lands on the first'() {
    await fresh();
    await p.tap({ text: 'Swap', in: '.gym-card' }); await p.tap('[data-pick="backup"]'); await log(squat.id); await pick(squat.id);
    await p.tap({ text: 'Swap', in: '.gym-card' }); await p.tap('[data-pick="plan"]');
    await p.tap({ text: 'Add an exercise' }); await p.tap('#gym-find'); await p.type(squat.backup.name.slice(0, 10)); await p.tap(`[data-hit="${squat.backup.id}"]`);
    await p.tap(SAVE); await landedOnce(2); await sleep(860);
    assert.deepEqual(landed().map((x) => `${x.body.exerciseId}:${x.body.setIdx}`), [`${squat.backup.id}:1`, `${squat.backup.id}:11`]);
    await p.tap(setBtn(squat.backup.id, 1)); await type('r', '9'); await p.tap(SAVE); await landedOnce(3); assert.equal(landed().at(-1).body.setIdx, 11, 'and correcting it stays on it');
    db.saved = [landed()[0], landed()[2]].map((x) => ({ exercise_id: x.body.exerciseId, exercise_name: x.body.exerciseName, set_idx: x.body.setIdx, weight: x.body.weight, reps: x.body.reps, done: true, swapped_from: x.body.swappedFrom, day: 'w1', at: x.body.loggedAt }));
    await fresh(); assert.match(await p.text('.gym-count'), /1 of 24 sets, plus 1/, 'both are there on another phone');
  },
  async 'a page left open while another tab trained: it shows those sets, and says so to the server'() {
    await fresh();
    await p.eval(`localStorage.setItem('gym:log2:${DATE}', JSON.stringify({ rows: { '${squat.id}': [{ ex: '${squat.id}', name: 'Back squat', w: 85, r: 8, done: true, at: Date.now(), n: 1 }] }, extras: {} })); document.dispatchEvent(new Event('visibilitychange')); 1`);
    await p.until(`/1 of 3/.test(document.querySelector('[data-row="${squat.id}"]').innerText)`, 'the set of the other tab');
    await log(raise.id); await landedOnce(1); assert.ok(landed()[0].body.ifEmptyAt);
    await p.reload(); assert.deepEqual([await doneOn(squat.id), await doneOn(raise.id)], [1, 1], 'neither tab wrote over the other on the phone');
  },
  async 'a set another page left on the phone goes out from the page in front'() {
    await fresh(); const k = `set:${DATE}:${squat.id}:1`, at = await p.eval('Date.now()');
    const left = JSON.stringify({ key: k, url: '/gym/api/set', at, n: 1, body: { date: DATE, day: 'w1', exerciseId: squat.id, exerciseName: 'Back squat', setIdx: 1, weight: 85, reps: 8, done: true, loggedAt: new Date(at).toISOString() } });
    const back = (m) => { mode = m; posts = []; return p.eval(`localStorage.setItem('gym:out:${k}', ${JSON.stringify(left)}); document.dispatchEvent(new Event('visibilitychange')); 1`); };
    await back('ok'); await landedOnce(1); await sleep(300);
    assert.deepEqual(posts.map((x) => [x.path, x.body.weight, x.body.reps]), [['/gym/api/set', 85, 8]], 'once, with its numbers');
    assert.equal(await p.eval(`localStorage.getItem('gym:out:${k}')`), null, 'and it is off the phone');
    await back('offline'); await p.until("document.body.innerText.includes('1 set is kept')", 'without signal it is said to wait');
    await p.eval(`localStorage.removeItem('gym:out:${k}'); 1`); mode = 'ok'; posts = [];
    await p.eval("window.dispatchEvent(new Event('online')); 1"); await p.until("!document.body.innerText.includes('1 set is kept')", 'its own page sent it: nothing waits'); await sleep(200);
    assert.deepEqual(posts, [], 'and it is not sent again');
  },
  async 'finish without signal: kept, said, and sent by itself'() {
    await fresh(); await p.tap('[data-next]'); await landedOnce(1); mode = 'offline';
    await p.tap({ text: 'Finish workout' }); await p.tap({ text: 'Finish anyway' });
    await p.until("document.body.innerText.includes('No signal. What you did is kept')", 'the no-signal line');
    mode = 'ok'; posts = []; await p.eval("window.dispatchEvent(new Event('online')); 1");
    await p.until("!document.body.innerText.includes('No signal.')", 'the line goes away');
    assert.deepEqual(posts.map((x) => x.path), ['/gym/api/finish']);
  },
  async 'finish with sets still on the phone: the sets first, then the finish, and nothing false said'() {
    await fresh(); mode = 'offline';
    await p.tap('[data-next]'); await p.until("document.body.innerText.includes('1 set is kept')", 'kept');
    await p.tap({ text: 'Finish workout' }); await p.tap({ text: 'Finish anyway' }); await p.until("document.querySelector('.gym-sum')", 'the summary'); await sleep(300);
    assert.ok(!posts.some((x) => x.path === '/gym/api/finish'), 'it does not overtake the set');
    mode = 'ok'; posts = []; await p.eval("window.dispatchEvent(new Event('online')); 1"); await p.until("!document.body.innerText.includes('No signal.')", 'the line goes away');
    assert.deepEqual(posts.map((x) => x.path), ['/gym/api/set', '/gym/api/finish']); assert.ok(!(await p.text('body')).includes('nothing to finish'));
  },
  async 'yesterday\'s page while today is asked for: nothing to tap, and it gives up after four seconds'() {
    await fresh();
    await p.eval("(() => { const R = Date; window.Date = class extends R { constructor(...a) { if (a.length) super(...a); else super(R.now() + 864e5); } static now() { return R.now() + 864e5; } }; const f = window.fetch; window.fetch = (u, o) => (String(u).includes('manifest') ? new Promise((_, no) => o.signal.addEventListener('abort', () => no(o.signal.reason))) : f(u, o)); document.dispatchEvent(new Event('visibilitychange')); return 1; })()");
    await p.until("document.body.innerText.includes('Opening today')", 'it says what it is doing');
    assert.equal(await p.eval("document.querySelectorAll('[data-set], [data-next]').length"), 0);
    await sleep(4200); await p.until("document.body.innerText.includes('this page is from')", 'it gives up');
  },
  async 'back to training after a Finish that never left: it is not sent'() {
    await fresh(); await p.tap('[data-next]'); await landedOnce(1); mode = 'offline';
    await p.tap({ text: 'Finish workout' }); await p.tap({ text: 'Finish anyway' }); await p.until("document.body.innerText.includes('No signal.')", 'the no-signal line');
    await p.tap({ text: 'Fix or add a set' }); await log(raise.id); mode = 'ok'; posts = [];
    await p.eval("window.dispatchEvent(new Event('online')); 1"); await landedOnce(1); await sleep(300);
    assert.deepEqual(posts.map((x) => x.path), ['/gym/api/set']);
  },
  async 'the same after the page was opened again: the Finish is forgotten, not sent over a workout going on'() {
    await fresh(); await p.tap('[data-next]'); await landedOnce(1); mode = 'offline';
    await p.tap({ text: 'Finish workout' }); await p.tap({ text: 'Finish anyway' }); await p.until("document.body.innerText.includes('No signal.')", 'the no-signal line');
    await p.reload(); await p.until("document.querySelector('[data-next]')", 'the workout is still open');
    await log(raise.id); mode = 'ok'; posts = [];
    await p.eval("window.dispatchEvent(new Event('online')); 1"); await landedOnce(1); await sleep(300);
    assert.deepEqual(posts.map((x) => x.path), ['/gym/api/set']);
  },
  async 'a Finish of another day that is refused says nothing about today'() {
    await fresh(); const old = `finish:${daysAgo(1)}:w1`;
    await p.eval(`localStorage.clear(); localStorage.setItem('gym:out:${old}', ${JSON.stringify(JSON.stringify({ key: old, url: '/gym/api/finish', at: 5, n: 1, body: { date: daysAgo(1), day: 'w1', status: 'finished' } }))}); 1`);
    mode = 'taken'; posts = []; await p.reload();
    await p.until("!Object.keys(localStorage).some((k) => k.startsWith('gym:out:finish:'))", 'it was answered'); await sleep(200);
    assert.deepEqual(posts.map((x) => x.path), ['/gym/api/finish']); assert.ok(!(await p.text('body')).includes('nothing to finish'));
  },
  async 'a note says saved only when it is'() {
    await fresh(); mode = 'offline';
    await p.tap('#gym-note'); await p.type('Knee fine'); await p.tap({ text: 'Save note' });
    await p.until("document.querySelector('.gym-note').innerText.includes('Kept on this phone until it saves: Knee fine')", 'kept');
    await p.reload(); assert.ok(!(await p.text('.gym-note')).includes('Saved'), 'nor after opening the page again');
    mode = 'ok'; await p.eval("window.dispatchEvent(new Event('online')); 1");
    await p.until("document.querySelector('.gym-note').innerText.includes('Saved: Knee fine')", 'saved');
  },
  async 'yesterday\'s page: today opens with signal, and without it no set goes under yesterday'() {
    await fresh();
    await p.eval("(() => { const R = Date; window.Date = class extends R { constructor(...a) { if (a.length) super(...a); else super(R.now() + 864e5); } static now() { return R.now() + 864e5; } }; window.realFetch = window.fetch; window.fetch = (u, o) => (String(u).includes('manifest') ? Promise.reject(new TypeError('offline')) : window.realFetch(u, o)); document.dispatchEvent(new Event('visibilitychange')); window.stamp = 1; return 1; })()");
    await p.until("document.body.innerText.includes('this page is from')", 'it says so');
    assert.equal(await p.eval("document.querySelectorAll('[data-set], [data-next]').length"), 0);
    await p.eval('window.fetch = window.realFetch; 1'); await p.tap({ text: 'Try again' });
    await p.until("window.stamp === undefined && !!document.querySelector('[data-next]')", 'the page opened again');
  },
  async 'a set of an earlier day still on the phone goes out, and today is worked out again'() {
    await p.open(`${URL_}/manifest.webmanifest`);
    await p.eval(`localStorage.clear(); localStorage.setItem('gym:out:set:old', ${JSON.stringify(JSON.stringify({ key: 'set:old', url: '/gym/api/set', at: 5, n: 1, body: { date: daysAgo(1), day: 'w1', exerciseId: squat.id, setIdx: 1, weight: 80, reps: 7, done: true } }))}); 1`);
    posts = []; mode = 'slow'; await p.open(`${URL_}/gym`);
    db.workouts = [{ date: daysAgo(1), day: 'w1', ended: false, sets: 24 }];
    await p.until(`document.querySelector('h1')?.innerText === ${JSON.stringify(program.days.w2.title)}`, 'the next workout, without him doing anything');
    assert.equal(sets().length, 1);
  },
  async 'skip a lift, and bring it back by tapping it'() {
    await fresh();
    await p.tap({ text: 'Swap', in: '.gym-card' }); await p.tap({ text: 'Skip back squat today' });
    assert.match(await line(squat.id), /Skipped/); assert.match(await panel(), new RegExp(`^${raise.name} `));
    await log(raise.id); assert.match(await panel(), new RegExp(`^${raise.name} .*Log set 2`));
    await pick(squat.id); assert.match(await panel(), new RegExp(`^${squat.name} .*Log set 1`)); assert.ok(!(await line(squat.id)).includes('Skipped'));
  },
  async 'add a lift: its weight is there, and a fourth set works (notes 124 and 126)'() {
    db.turns = [{ exercise_id: 'plate-chest-row', date: '2026-12-24', sets: [[30, 12], [30, 12], [30, 12]] }];
    await fresh();
    await p.tap({ text: 'Add an exercise' }); await p.tap('#gym-find'); await p.type('chest supported row'); assert.match(await p.text('[data-hit="plate-chest-row"]'), /35 kg a side × 10/); await p.tap('[data-hit="plate-chest-row"]');
    assert.match(await panel(), /Weight on each side .* 35 kg/);
    for (let i = 0; i < 4; i++) await log('plate-chest-row');
    await landedOnce(4);
    assert.deepEqual(landed().map((x) => [x.body.exerciseId, x.body.setIdx, x.body.swappedFrom]), [1, 2, 3, 4].map((i) => ['plate-chest-row', i, null]));
    assert.match(await p.text('.gym-count'), /0 of 24 sets, plus 4/);
    await p.reload(); assert.equal(await doneOn('plate-chest-row'), 4);
  },
  async 'no signal: it says so, keeps the set, and sends the newest number later'() {
    await fresh(); mode = 'offline';
    await log(squat.id); await pick(squat.id); await p.tap(setBtn(squat.id, 1)); await to('r', squat.start.r - 1); await p.tap(SAVE);
    await p.until("document.body.innerText.includes('No signal.')", 'the no-signal line');
    await p.reload(); assert.equal(await doneOn(squat.id), 1, 'the set is still on the screen after closing the page');
    mode = 'ok'; await p.eval("window.dispatchEvent(new Event('online')); 1"); await landedOnce(1);
    assert.deepEqual([landed().at(-1).body.setIdx, landed().at(-1).body.reps], [1, squat.start.r - 1]);
    await p.until("!document.body.innerText.includes('No signal.')", 'the line goes away');
    assert.equal(await p.eval("Object.keys(localStorage).filter((k) => k.startsWith('gym:out:')).length"), 0);
  },
  async 'signed out: the password goes in right there and the set saves'() {
    await fresh(); mode = 'locked';
    await p.tap(SAVE);
    await p.until("document.querySelector('.save-blocked input[type=password]')", 'the password box');
    await p.tap('.save-blocked input'); await p.type('x'); await p.tap({ text: 'Unlock and save' });
    await landedOnce(1); assert.ok(unlocked);
    await p.until("!document.querySelector('.save-blocked')", 'the box goes away');
  },
  async 'a set the server holds with other numbers: told which, and those are shown (note 127)'() {
    await fresh(); mode = 'taken'; held = { weight: 77.5, reps: 9, done: true };
    await p.tap(SAVE);
    await p.until("document.querySelector('[role=alert]')?.innerText.includes('77.5 × 9')", 'the hint with the numbers'); await sleep(860);
    mode = 'ok'; await pick(squat.id); assert.match(await p.text(setBtn(squat.id, 1)), /77.5 kg × 9/);
    await p.tap(setBtn(squat.id, 1)); await to('r', 8); await p.tap(SAVE); await landedOnce(1);
    assert.deepEqual([landed()[0].body.weight, landed()[0].body.reps], [77.5, 8]);
  },
  async 'sets from another screen are there when the page opens, a swap included'() {
    const at = new Date(Date.now() - 6e5).toISOString();
    db.saved = [{ exercise_id: squat.id, exercise_name: squat.name, set_idx: 1, weight: 85, reps: 6, done: true, day: 'w1', at },
      { exercise_id: raise.backup.id, exercise_name: raise.backup.name, set_idx: 1, weight: 8, reps: 12, done: true, swapped_from: raise.id, day: 'w1', at }];
    db.workouts = [{ date: DATE, day: 'w1', ended: false, sets: 2 }];
    await fresh();
    assert.match(await p.text(setBtn(squat.id, 1)), /85 kg × 6/); assert.match(await line(raise.id), new RegExp(raise.backup.name));
    assert.match(await panel(), /Log set 2/); assert.equal(await value('w'), '85', 'and the weight he used stays');
  },
  async 'the workout after the last one, whatever the weekday, and a short one comes again'() {
    db.workouts = [{ date: daysAgo(1), day: 'w1', ended: true, sets: 20 }];
    await fresh(); assert.equal(await p.text('h1'), program.days.w2.title);
    db.workouts = [{ date: daysAgo(1), day: 'w1', ended: true, sets: 5 }];
    await fresh(); assert.equal(await p.text('h1'), program.days.w1.title);
    /* Another one picked and left early: what was due is still due, and it says so. */
    await p.tap({ text: program.days.w2.title, in: '.gym-other' }); await p.tap('[data-next]'); await landedOnce(1);
    await p.tap({ text: 'Finish workout' }); assert.match(await p.text('.gym-ask'), new RegExp(`the next workout is still: ${program.days.w1.title}`)); await p.tap({ text: 'Finish anyway' });
    await p.until("document.querySelector('.gym-sum')", 'the summary'); assert.match(await p.text('.gym-next'), new RegExp(`${program.days.w1.title} comes next`));
  },
  async 'what he did last time sets today, and says why'() {
    db.turns = [{ exercise_id: squat.id, date: daysAgo(4) < program.countFrom ? program.countFrom : daysAgo(4), sets: [[80, 10], [80, 10], [80, 10]] }];
    await fresh();
    const c = await panel();
    if (daysAgo(1) >= program.countFrom) { assert.match(c, /85 kg/); assert.match(c, /Up from last time/); }
    await p.tap({ text: 'How to', in: '.gym-card' });
    assert.match(await p.text('dialog'), /Why it is here/); assert.match(await p.text('dialog'), new RegExp(squat.how.slice(0, 20)));
    await p.key('Escape'); assert.equal(await p.eval("!!document.querySelector('dialog')"), false);
  },
  async 'another workout today, asked for once'() {
    await fresh();
    await p.tap({ text: program.days.w2.title, in: '.gym-other' });
    assert.equal(await p.text('h1'), program.days.w2.title);
    await p.tap('[data-next]'); await landedOnce(1);
    assert.deepEqual([landed()[0].body.day, landed()[0].body.exerciseId], ['w2', lifts('w2')[0].id]);
    assert.equal(await p.eval("!!document.querySelector('.gym-other')"), false);
  },
  async 'finish early: asks once, says it comes again, and can go back'() {
    await fresh();
    await p.tap('[data-next]'); await p.tap({ text: 'Finish workout' });
    assert.match(await p.text('.gym-ask'), /23 sets are not done.*comes again next time/);
    await p.tap({ text: 'Keep going' }); assert.equal(posts.filter((x) => x.path === '/gym/api/finish').length, 0);
    await p.tap({ text: 'Finish workout' }); await p.tap({ text: 'Finish anyway' });
    await p.until("document.querySelector('.gym-sum')", 'the summary');
    assert.match(await p.text('.gym-next'), new RegExp(`${program.days.w1.title} comes again`));
    await p.tap({ text: 'Fix or add a set' }); assert.equal(await doneOn(squat.id), 1);
    await log(squat.id); await landedOnce(2);
  },
  async 'a finished workout opens on its summary'() {
    db.saved = [1, 2, 3].map((i) => ({ exercise_id: squat.id, exercise_name: squat.name, set_idx: i, weight: 80, reps: 8, done: true, day: 'w1', at: new Date(Date.now() - 6e5).toISOString() }));
    db.workouts = [{ date: DATE, day: 'w1', ended: true, sets: 3 }]; db.ended = [{ day: 'w1', status: 'finished' }];
    await fresh(); assert.match(await p.text('.gym-sum'), /80 × 8, 8, 8/);
  },
  async 'a note: kept while he types, saved once with its own key'() {
    await fresh();
    await p.tap('#gym-note'); await p.type('Left knee a bit stiff'); await p.reload();
    assert.equal(await p.eval("document.querySelector('#gym-note').value"), 'Left knee a bit stiff');
    await p.tap({ text: 'Save note' });
    await p.until("document.querySelector('.gym-note').innerText.includes('Saved: Left knee')", 'it says saved');
    const notes = posts.filter((x) => x.path === '/gym/api/note');
    assert.equal(notes.length, 1); assert.equal(notes[0].body.body, 'Left knee a bit stiff'); assert.match(notes[0].body.clientKey, /^note:/); assert.equal(notes[0].body.day, 'w1');
  },
  async 'the line about the last workout shows before the first set and then gets out of the way'() {
    db.workouts = [{ date: daysAgo(1), day: 'w1', ended: true, sets: 24 }];
    db.reviews = [{ date: daysAgo(3), day: 'w3', line: 'An old line.', adjust: [] }];
    await fresh(); assert.equal(await p.eval("!!document.querySelector('.gym-review')"), false, 'an older line is not shown as news');
    db.reviews = [{ date: daysAgo(1), day: 'w1', line: 'Your row went up two reps.', adjust: [] }];
    await fresh(); assert.match(await p.text('.gym-review'), /two reps/);
    await p.tap('[data-next]'); assert.equal(await p.eval("!!document.querySelector('.gym-review')"), false);
  },
  async 'his notes and the words about them show only on a device that is signed in'() {
    db.workouts = [{ date: daysAgo(1), day: 'w1', ended: true, sets: 5 }];
    db.reviews = [{ date: daysAgo(1), day: 'w1', line: 'You wrote that your knee hurt.', adjust: [{ id: squat.id, w: 75, r: 8, why: 'Your knee hurt.' }] }];
    db.log = [{ date: '2026-12-24', day: 'lo1', day_title: 'Lower 1', minutes: 80, has_app: true }];
    db.logSets = [{ date: '2026-12-24', exercise_id: 'bb-back-squat', exercise_name: 'BB Back Squat', set_idx: 1, weight: 80, reps: 7 }];
    db.notes = [{ date: '2026-12-24', body: 'Knee hurt' }];
    signedIn = false;
    try {
      await fresh(); assert.match(await panel(), /75 kg/, 'the number is the same for everybody');
      assert.ok(!/knee hurt/i.test(await p.eval('document.documentElement.outerHTML')));
      await fresh('/gym/log'); await p.tap('.past summary'); assert.match(await p.text('.past'), /80 × 7/);
      assert.ok(!/knee hurt/i.test(await p.eval('document.documentElement.outerHTML')));
    } finally { signedIn = true; }
    await fresh(); assert.match(await p.text('.gym-review'), /your knee hurt/); assert.match(await panel(), /Your knee hurt\./, 'and the reason is by the weight');
    await p.tap({ text: 'How to', in: '.gym-card' }); assert.match(await p.text('dialog'), /Your knee hurt/);
  },
  async 'a set still waiting from the page before this one goes out'() {
    await p.open(`${URL_}/manifest.webmanifest`);
    posts = []; mode = 'ok';
    await p.eval(`localStorage.clear(); localStorage.setItem('gym:out:extra:old', ${JSON.stringify(JSON.stringify({ key: 'extra:old', url: '/gym/api/set', at: 5, n: 1, body: { date: '2026-12-24', day: 'lo1', exerciseId: 'dip', weight: null, reps: 5, offPlan: true } }))}); 1`);
    await p.open(`${URL_}/gym`); await landedOnce(1);
    assert.deepEqual([sets()[0].body.exerciseId, sets()[0].body.offPlan, sets()[0].body.clientKey], ['dip', true, 'extra:old']);
    assert.equal(sets().length, 1);
  },
  async 'the seconds of a carry climb in fives and are called seconds'() {
    db.workouts = [{ date: daysAgo(1), day: 'w1', ended: true, sets: 24 }];
    await fresh(); await pick(carry.id); assert.match(await p.text('[data-num="r"]'), /^Seconds − to 35 40 \+ to 45$/);
    await to('r', 45); await p.tap(SAVE); await landedOnce(1); assert.equal(landed()[0].body.reps, 45);
  },
  async 'his workout of December 26, in his order and with his numbers: every tap counted'() {
    /* What he had to do that day: three hip thrusts in a row, 64, 77, 84, no plank, then 63 on the leg curl and the abduction. Most of
       it was typed after a wrong number had been saved, and two planks were saved by accident. */
    const [thrust] = lifts('w3'), at = (id) => lifts('w3').find((l) => l.id === id), curl = at('leg-curl'), abd = at('machine-hip-abduction');
    db.workouts = [{ date: daysAgo(1), day: 'w2', ended: true, sets: 24 }];
    db.known = [{ exercise_id: thrust.id, w: [57] }, { exercise_id: curl.id, w: [50, 54] }];
    await fresh(); let n = 0; const tap = async (x) => { n++; await p.tap(x); };
    const save = async () => { await tap(SAVE); await sleep(860); };
    const go = async (what, v) => { n += await to(what, v); };
    await tap('[data-num="w"] .gym-val'); await tap('[data-key="6"]'); await tap('[data-key="4"]'); await save();
    await tap(`[data-row="${thrust.id}"]`);
    /* From here the stack is known: 70 and 77 are on the buttons, and he types nothing. */
    assert.match(await p.text('[data-num="w"]'), /− to 57 64 kg \+ to 70$/); await go('w', 77); await save();
    await go('w', 84); await save();
    await tap(`[data-row="${curl.id}"]`); await tap('[data-num="w"] .gym-val'); await tap('[data-key="6"]'); await tap('[data-key="3"]');
    await go('r', 15); await save(); await tap(`[data-row="${abd.id}"]`); await save();
    await landedOnce(5);
    assert.deepEqual(sets().map((x) => [x.body.exerciseId, x.body.setIdx, x.body.weight, x.body.reps, x.body.done]), [[thrust.id, 1, 64, 10, true], [thrust.id, 2, 77, 10, true], [thrust.id, 3, 84, 10, true], [curl.id, 1, 63, 15, true], [abd.id, 1, abd.start.w, 15, true]]);
    assert.equal(sets().length, 5, 'five sets, five sends: nothing saved wrong and fixed after, no plank by accident');
    console.log(`        his December 26: ${n} taps for 5 sets`);
  },
  async 'a swap that makes two machines of a pair: one lift to its end, no walking between them'() {
    const [press, fly] = [lifts('w1')[4], lifts('w1')[5]];
    await fresh(); await pick(fly.id); await p.tap({ text: 'Swap', in: '.gym-card' }); await p.tap('[data-pick="backup"]');
    await p.eval("const u = Object.keys(localStorage).find((k) => k.startsWith('gym:ui2:')), v = JSON.parse(localStorage[u]); v.alone = {}; localStorage[u] = JSON.stringify(v); 1"); await p.reload();
    await log(press.id); assert.equal(await p.eval("document.querySelector('.gym-card').dataset.lift"), press.id, 'still on the press');
  },
  async 'a hundred taps anywhere, one: what is saved is always what was on the screen'() { await anywhere(7); },
  async 'a hundred taps anywhere, two: what is saved is always what was on the screen'() { await anywhere(101); },
  async 'a hundred taps anywhere, three: what is saved is always what was on the screen'() { await anywhere(2026); },
  async 'every tap is kept and sent, by name, a tap on nothing too, and never what he writes'() {
    await fresh(); await to('w', squat.start.w + 5); await p.tap(SAVE); await p.tap('.gym-sets span'); await p.tap('#gym-note'); await p.type('Secret words');
    mode = 'offline'; const hide = "Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); 1";
    await p.eval(hide); await sleep(200); taps = []; mode = 'ok'; await p.eval(hide); await sleep(300);
    assert.deepEqual(taps.map((x) => x.what), [`higher weight ${squat.start.w + 5}`, 'save set', 'nothing: on', 'box gym-note'], 'kept while there was no signal');
    assert.deepEqual([taps[1].lift, taps[1].set], [squat.id, 1]); assert.ok(!JSON.stringify(taps).includes('Secret')); assert.equal(await p.eval("localStorage.getItem('gym:taps')"), null, 'and not twice');
  },
  async 'the program page: every lift with its reason, the rules, the calendar, the studies'() {
    await fresh('/gym/program');
    const t = await p.text('.wrap');
    for (const d of ['w1', 'w2', 'w3']) for (const e of lifts(d)) { assert.ok(t.includes(e.why), `${e.id}: the reason`); assert.ok(t.toLowerCase().includes(e.backup.name.toLowerCase()), `${e.id}: the backup`); }
    for (const s of program.sources) assert.ok(t.includes(s.limit), s.name);
    assert.equal(await p.eval("document.querySelectorAll('.prog-weeks > i').length"), 60);
    assert.deepEqual(p.errors, []);
  },
  async 'past workouts: a day opens to its sets and his note'() {
    db.log = [{ date: '2026-12-24', day: 'lo1', day_title: 'Lower 1: squat', minutes: 80, has_app: true }, { date: '2026-07-01', minutes: 92, has_app: false }];
    db.logSets = [1, 2].map((i) => ({ date: '2026-12-24', exercise_id: 'bb-back-squat', exercise_name: 'BB Back Squat', set_idx: i, weight: 80, reps: 8 - i }));
    db.notes = [{ date: '2026-12-24', body: 'Felt good' }];
    await fresh('/gym/log');
    await p.tap('.past summary'); assert.match(await p.text('.past'), /Lower 1 2 sets Barbell back squat 80 × 7, 6 Felt good 80 min .*No sets written down 92 min/);
    assert.deepEqual(p.errors, []);
  },
  async 'the database down: the page says so and does not pretend'() {
    db.down = true; await fresh();
    assert.ok(!(await p.text('body')).includes('Squat rack')); assert.ok((await p.text('body')).length > 40);
  },
  async 'thumbs: every control is 44 px, nothing runs off the side, nothing reads undefined'() {
    const look = async (where) => {
      const bad = await p.eval(`(() => {
        const out = [];
        if (document.documentElement.scrollWidth > innerWidth) out.push('wider than the screen: ' + document.documentElement.scrollWidth);
        for (const e of document.querySelectorAll('main button, .training button, .training a, .training summary, .training input, .training textarea')) {
          if (e.closest('.prog-list') || e.closest('p')) continue;
          const r = e.getBoundingClientRect(); if (!r.width) continue;
          const box = r;
          if (box.height < 43.5 || box.width < 43.5) out.push((e.innerText || e.id || e.className).slice(0, 30) + ' ' + Math.round(box.width) + 'x' + Math.round(box.height));
          if (r.right > innerWidth + 1 || r.left < -1) out.push('off the side: ' + (e.innerText || e.className).slice(0, 30));
        }
        const m = document.body.innerText.match(/undefined|NaN|\\[object|null/); if (m) out.push('reads ' + m[0]);
        return out;
      })()`);
      assert.deepEqual(bad, [], where);
    };
    for (const d of ['w1', 'w2', 'w3']) {
      db.workouts = d === 'w1' ? [] : [{ date: daysAgo(1), day: d === 'w2' ? 'w1' : 'w2', ended: true, sets: 24 }];
      await fresh();
      for (const l of lifts(d)) { await pick(l.id); await look(`${d} ${l.id}`); }
      await p.tap('[data-num="r"] .gym-val'); await look(`${d} with the keys`);
      assert.ok(await p.eval("(() => { const v = document.querySelector('.gym-val.on').getBoundingClientRect(), b = document.querySelector('.gym-save').getBoundingClientRect(); return v.top >= 0 && b.bottom <= innerHeight; })()"), 'with the keys open, the value and the yellow button are both in sight');
      await log(lifts(d).at(-2).id); await look(`${d} with a set saved`);
      await pick(lifts(d)[0].id); await p.tap({ text: 'Swap', in: '.gym-card' }); await p.tap('#gym-find'); await p.type('press'); await look(`${d} swap`); await p.key('Escape');
    }
    await fresh('/gym/program'); await look('program');
  },
};

let failed = 0, ran = 0;
const t0 = Date.now();
try {
  if (!(await answers(`${URL_}/gym`, 60000))) throw new Error(`the local server never answered /gym\n${serverSaid.slice(-1500)}`);
  p = await phone();
  await catchWrites(p);
  for (const [i, [name, run]] of Object.entries(tests).entries()) {
    if (PART && i % 3 !== Number(PART)) continue;
    if (ONLY && !name.toLowerCase().includes(ONLY.toLowerCase())) continue;
    reset(); ran++;
    try { await run(); console.log(`  pass  ${name}`); } catch (e) {
      failed++;
      console.log(`  FAIL  ${name}\n        ${String(e.message).split('\n').slice(0, 14).join('\n        ')}`);
      if (SHOTS) await p.shot(join(SHOTS, `FAIL ${name.replace(/[^a-z0-9]+/gi, '-').slice(0, 60)}.png`)).catch(() => {});
      await p.keyboard(false).catch(() => {});
      continue;
    }
    if (SHOTS) await p.shot(join(SHOTS, `${String(i + 1).padStart(2, '0')} ${name.replace(/[^a-z0-9]+/gi, '-').slice(0, 60)}.png`));
  }
} catch (e) { failed++; console.log(`  FAIL  ${e.message}`); } finally {
  await p?.close(); killTree(server); pretend.close();
}
console.log(`${ran} ran, ${failed} failed, ${Math.round((Date.now() - t0) / 1000)} s`);
process.exit(failed || !ran ? 1 : 0);
