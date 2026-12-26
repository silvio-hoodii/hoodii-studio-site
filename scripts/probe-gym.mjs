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
let posts = [], mode = 'ok', held = null, unlocked = false, signedIn = true;
const catchWrites = (p) => p.intercept('*/api/*', async ({ url, body }) => {
  const path = new URL(url).pathname;
  if (path === '/api/unlock') { unlocked = true; mode = 'ok'; return { status: 200, body: { ok: true } }; }
  if (!WRITE_ROUTES.includes(path)) return 'pass';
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
  posts = []; mode = 'ok'; held = null; unlocked = false; p.errors.length = 0;
  await p.open(`${URL_}/manifest.webmanifest`);
  await p.eval('localStorage.clear(); sessionStorage.clear(); 1');
  await p.cookie(URL_, 'kos', signedIn ? 'probe' : 'nobody');
  await p.open(URL_ + path);
}
const setBtn = (id, n) => `[data-set="${id}:${n}"]`;
const did = (id, n) => p.eval(`document.querySelector(${JSON.stringify(setBtn(id, n))})?.classList.contains('did') ?? false`);
const card = (id) => p.eval(`document.querySelector('[data-lift="${id}"]')?.innerText.replace(/\\s+/g, ' ') ?? null`);
const next = () => p.text('.gym-now');
const landedOnce = (n) => p.until('1', 'x').then(async () => { for (let i = 0; i < 60 && landed().length < n; i++) await sleep(50); assert.ok(landed().length >= n, `${landed().length} of ${n} sets reached the server`); });
const [squat, raise] = lifts('w1'), row = lifts('w1')[2], carry = lifts('w2').at(-1);
/** Presses the big button until the workout is over. The page ignores a second press within a second, on purpose. */
async function doAll(max = 40) {
  let n = 0;
  while (n < max && (await p.eval("!!document.querySelector('[data-next]')"))) { await p.tap('[data-next]'); n++; await sleep(860); }
  return n;
}

const tests = {
  async 'the first screen: today, the four stops, one open, the numbers there'() {
    await fresh();
    assert.equal(await p.text('h1'), program.days.w1.title);
    assert.equal(await p.eval("document.querySelectorAll('.gym-stop').length"), 4);
    assert.equal(await p.eval("document.querySelectorAll('.gym-stop.open').length"), 1);
    const c = await card(squat.id);
    assert.match(c, new RegExp(`${squat.start.w} kg`)); assert.match(c, new RegExp(`${squat.start.r} reps`));
    assert.match(await next(), new RegExp(`Now, set 1 of 3 ${squat.name}, ${squat.start.w} × ${squat.start.r} Set done`));
    assert.deepEqual(p.errors, []);
  },
  async 'one tap is one set, saved with everything in it'() {
    await fresh();
    await p.tap(setBtn(squat.id, 1)); await landedOnce(1);
    const { loggedAt, ifEmptyAt, sentAt, ...b } = sets()[0].body;
    assert.ok(Date.parse(ifEmptyAt) <= Date.parse(loggedAt), 'and since when this page saw it empty');
    assert.deepEqual(b, { date: DATE, day: 'w1', dayTitle: program.days.w1.title, exerciseId: squat.id, exerciseName: squat.name, setIdx: 1, weight: squat.start.w, reps: squat.start.r, done: true, swappedFrom: null, suggW: squat.start.w, suggR: squat.start.r });
    assert.ok(Math.abs(Date.now() - Date.parse(loggedAt)) < 20000);
    assert.equal(sets().length, 1);
    await p.until("document.querySelector('.gym-fix-top')?.innerText.includes('Saved: ')", 'it says saved');
    assert.match(await next(), new RegExp(`Now, set 1 of 3 ${raise.name}`), 'the partner comes next, with no rest');
    assert.ok(!(await next()).includes('Rest'));
  },
  async 'rest runs after both, and says what comes then'() {
    await fresh();
    await p.tap('[data-next]'); await sleep(950); await p.tap('[data-next]');
    assert.match(await next(), new RegExp(`Rest (2:00|1:5\\d), then set 2 of 3 ${squat.name}`));
    await p.reload();
    assert.match(await next(), /Rest (2:00|1:\d\d), then/, 'the clock goes on after the page is opened again');
    assert.ok(await did(squat.id, 1)); assert.ok(await did(raise.id, 1));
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
    assert.deepEqual(posts.at(-1), { path: '/gym/api/finish', body: { date: DATE, day: 'w1', status: 'finished' }, mode: 'ok' });
    assert.equal(await p.eval("document.querySelectorAll('.gym-sum-row').length"), 8);
    assert.match(await p.text('.gym-next'), new RegExp(program.days.w2.title));
    assert.match(await p.text('.gym-sum'), new RegExp(`Next time ${squat.start.w} × ${squat.start.r + 1}`));
  },
  async 'a double tap on the big button is one set'() {
    await fresh();
    await p.tap('[data-next]'); await p.tap('[data-next]'); await sleep(200);
    assert.equal(new Set(sets().map((x) => x.body.exerciseId)).size, 1);
  },
  async 'different reps: one tap on the number, the same set'() {
    await fresh();
    await p.tap(setBtn(squat.id, 1)); await p.tap({ text: '5', in: '.gym-reps', exact: true }); await landedOnce(2);
    const last = landed().at(-1).body;
    assert.deepEqual([last.exerciseId, last.setIdx, last.weight, last.reps], [squat.id, 1, squat.start.w, 5]);
    assert.match(await p.text(setBtn(squat.id, 1)), /^5 /);
  },
  async 'a different weight stays for the next sets, by the plus or typed'() {
    await fresh();
    await p.tap(setBtn(squat.id, 1)); await p.tap('[aria-label="Heavier"]');
    await p.tap(setBtn(squat.id, 2)); await landedOnce(3);
    assert.equal(landed().at(-1).body.weight, squat.start.w + 5);
    await p.tap('.gym-kg input'); await p.keyboard(true);
    assert.ok(await p.eval("(() => { const r = document.querySelector('.gym-kg input').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()"), 'the box is in sight with the keyboard up');
    await p.eval("document.querySelector('.gym-kg input').select(); 1"); await p.type('82,5'); await p.key('Enter'); await p.keyboard(false);
    await landedOnce(4);
    assert.deepEqual([landed().at(-1).body.setIdx, landed().at(-1).body.weight], [2, 82.5]);
    await p.tap(setBtn(squat.id, 3)); await landedOnce(5);
    assert.equal(landed().at(-1).body.weight, 82.5);
  },
  async 'the weight can be set before the first set'() {
    await fresh();
    await p.tap(`[data-lift="${squat.id}"] .gym-weight`); await p.tap('[aria-label="Lighter"]');
    assert.equal(sets().length, 0, 'no set is saved by choosing a weight');
    await p.tap('[data-next]'); await landedOnce(1);
    assert.equal(landed()[0].body.weight, squat.start.w - 5);
  },
  async 'undo takes the set back, on the server too'() {
    await fresh();
    await p.tap(setBtn(squat.id, 1)); await p.tap({ text: 'Undo' }); await landedOnce(2);
    const last = landed().at(-1).body;
    assert.deepEqual([last.setIdx, last.done, last.reps, last.weight], [1, false, null, null]);
    assert.ok(!(await did(squat.id, 1)));
    await p.reload(); assert.ok(!(await did(squat.id, 1)), 'and it stays back after opening the page again');
    assert.match(await next(), new RegExp(`Now, set 1 of 3 ${squat.name}`));
  },
  async 'swap in one tap, with its own weight (notes 125 and 103)'() {
    await fresh();
    await p.tap(setBtn(squat.id, 1));
    await p.tap({ text: 'Swap', in: `[data-lift="${squat.id}"]` }); await p.tap('[data-pick="backup"]');
    const c = await card(squat.backup.id);
    assert.match(c, new RegExp(squat.backup.name)); assert.match(c, new RegExp(`${squat.backup.start.w} kg a side`));
    assert.match(c, new RegExp(`Instead of ${squat.name.toLowerCase()}. Already done: ${squat.name.toLowerCase()} ${squat.start.w} × ${squat.start.r}`));
    assert.ok(await did(squat.id, 1), 'the set done before the swap is still there');
    await p.tap(setBtn(squat.id, 2)); await landedOnce(2);
    const b = landed().at(-1).body;
    assert.deepEqual([b.exerciseId, b.setIdx, b.swappedFrom, b.weight, b.reps], [squat.backup.id, 2, squat.id, squat.backup.start.w, squat.backup.start.r]);
    await p.reload();
    assert.match(await card(squat.backup.id), new RegExp(squat.backup.name), 'the swap is still there after opening the page again');
    await p.tap({ text: 'Swap', in: `[data-lift="${squat.backup.id}"]` }); await p.tap('[data-pick="plan"]');
    assert.match(await card(squat.id), new RegExp(`${squat.start.w} kg`));
  },
  async 'swap to anything by typing, with the weight from the last time (notes 108 and 124)'() {
    db.turns = [{ exercise_id: 'lat-pulldown', date: '2026-12-24', sets: [[100, 5], [100, 4], [100, 4]] }];
    await fresh();
    await p.tap({ text: 'Swap', in: `[data-lift="${squat.id}"]` });
    await p.tap('#gym-find'); await p.type('lat pull');
    assert.match(await p.text('[data-hit="lat-pulldown"]'), /100 kg × 5/);
    await p.tap('[data-hit="lat-pulldown"]'); await p.tap(setBtn(squat.id, 1)); await landedOnce(1);
    assert.deepEqual([landed()[0].body.exerciseId, landed()[0].body.weight, landed()[0].body.swappedFrom], ['lat-pulldown', 100, squat.id]);
  },
  async 'a lift of today found in the search leads to its stop, not to a second copy'() {
    await fresh();
    await p.tap({ text: 'Swap', in: `[data-lift="${squat.id}"]` });
    await p.tap('#gym-find'); await p.type('leg press');
    assert.match(await p.text('[data-hit="leg-press"]'), /stop 4 today/);
    await p.tap('[data-hit="leg-press"]');
    assert.ok(await p.eval("document.querySelector('#stop-3').classList.contains('open')"));
  },
  async 'a lift nobody listed goes in with the name he typed, and asks for its weight'() {
    await fresh();
    await p.tap({ text: 'Swap', in: `[data-lift="${squat.id}"]` });
    await p.tap('#gym-find'); await p.type('Zercher thing'); await p.tap('[data-hit="own"]');
    await p.tap(setBtn(squat.id, 1)); await landedOnce(1);
    assert.deepEqual([landed()[0].body.exerciseId, landed()[0].body.exerciseName, landed()[0].body.weight], ['own-zercher-thing', 'Zercher thing', null]);
    assert.match(await p.text('.gym-fix'), /What weight\?/);
    await p.tap('.gym-kg input'); await p.type('45'); await p.key('Enter'); await landedOnce(2);
    assert.deepEqual([landed().at(-1).body.setIdx, landed().at(-1).body.weight], [1, 45]);
  },
  async 'the same lift twice in a day: the second time never lands on the first'() {
    await fresh();
    await p.tap({ text: 'Swap', in: `[data-lift="${squat.id}"]` }); await p.tap('[data-pick="backup"]'); await p.tap(setBtn(squat.id, 1));
    await p.tap({ text: 'Swap', in: `[data-lift="${squat.backup.id}"]` }); await p.tap('[data-pick="plan"]');
    await p.tap({ text: 'Add a lift' }); await p.tap('#gym-find'); await p.type(squat.backup.name.slice(0, 10)); await p.tap(`[data-hit="${squat.backup.id}"]`);
    await p.tap(setBtn(squat.backup.id, 1)); await landedOnce(2);
    const keys = landed().map((x) => `${x.body.exerciseId}:${x.body.setIdx}`);
    assert.deepEqual(keys, [`${squat.backup.id}:1`, `${squat.backup.id}:11`]);
    await p.tap({ text: '9', in: '.gym-reps', exact: true }); await landedOnce(3); assert.equal(landed().at(-1).body.setIdx, 11, 'and correcting it stays on it');
    db.saved = landed().slice(-2).concat(landed()[0]).slice(1).map((x) => ({ exercise_id: x.body.exerciseId, exercise_name: x.body.exerciseName, set_idx: x.body.setIdx, weight: x.body.weight, reps: x.body.reps, done: true, swapped_from: x.body.swappedFrom, day: 'w1', at: x.body.loggedAt }));
    await fresh(); assert.match(await p.text('.gym-count'), /1 of 24 sets, plus 1/, 'both are there on another phone');
  },
  async 'a page left open while another tab trained: it shows those sets, and says so to the server'() {
    await fresh();
    await p.eval(`localStorage.setItem('gym:log2:${DATE}', JSON.stringify({ rows: { '${squat.id}': [{ ex: '${squat.id}', name: 'Back squat', w: 85, r: 8, done: true, at: Date.now(), n: 1 }] }, extras: {} })); document.dispatchEvent(new Event('visibilitychange')); 1`);
    await p.until(`document.querySelector('${setBtn(squat.id, 1)}').classList.contains('did')`, 'the set of the other tab');
    await p.tap(setBtn(raise.id, 1)); await landedOnce(1); assert.ok(landed()[0].body.ifEmptyAt);
    await p.reload(); assert.ok(await did(squat.id, 1)); assert.ok(await did(raise.id, 1), 'neither tab wrote over the other on the phone');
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
    await p.tap({ text: 'Fix or add a set' }); await p.tap(setBtn(raise.id, 1)); mode = 'ok'; posts = [];
    await p.eval("window.dispatchEvent(new Event('online')); 1"); await landedOnce(1); await sleep(300);
    assert.deepEqual(posts.map((x) => x.path), ['/gym/api/set']);
  },
  async 'the same after the page was opened again: the Finish is forgotten, not sent over a workout going on'() {
    await fresh(); await p.tap('[data-next]'); await landedOnce(1); mode = 'offline';
    await p.tap({ text: 'Finish workout' }); await p.tap({ text: 'Finish anyway' }); await p.until("document.body.innerText.includes('No signal.')", 'the no-signal line');
    await p.reload(); await p.until("document.querySelector('[data-next]')", 'the workout is still open');
    await p.tap(setBtn(raise.id, 1)); mode = 'ok'; posts = [];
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
  async 'skip a lift, and bring it back'() {
    await fresh();
    await p.tap({ text: 'Swap', in: `[data-lift="${squat.id}"]` }); await p.tap({ text: 'Skip back squat today' });
    assert.match(await card(squat.id), /Skipped today/); assert.match(await next(), new RegExp(`Now, set 1 of 3 ${raise.name}`));
    await p.tap({ text: 'Bring it back' });
    assert.match(await next(), new RegExp(`Now, set 1 of 3 ${squat.name}`));
  },
  async 'add a lift: its weight is there, and a fourth set works (notes 124 and 126)'() {
    db.turns = [{ exercise_id: 'plate-chest-row', date: '2026-12-24', sets: [[30, 12], [30, 12], [30, 12]] }];
    await fresh();
    await p.tap({ text: 'Add a lift' }); await p.tap('#gym-find'); await p.type('chest supported row'); assert.match(await p.text('[data-hit="plate-chest-row"]'), /35 kg a side × 10/); await p.tap('[data-hit="plate-chest-row"]');
    assert.match(await card('plate-chest-row'), /35 kg a side/);
    for (const i of [1, 2, 3]) await p.tap(setBtn('plate-chest-row', i));
    await p.tap('[aria-label^="One more set of"]'); await p.tap(setBtn('plate-chest-row', 4)); await landedOnce(4);
    assert.deepEqual(landed().map((x) => [x.body.exerciseId, x.body.setIdx, x.body.swappedFrom]), [1, 2, 3, 4].map((i) => ['plate-chest-row', i, null]));
    assert.match(await p.text('.gym-count'), /0 of 24 sets, plus 4/);
    await p.reload(); assert.ok(await did('plate-chest-row', 4));
  },
  async 'no signal: it says so, keeps the set, and sends the newest number later'() {
    await fresh(); mode = 'offline';
    await p.tap(setBtn(squat.id, 1)); await p.tap({ text: '6', in: '.gym-reps', exact: true });
    await p.until("document.body.innerText.includes('No signal.')", 'the no-signal line');
    await p.reload();
    assert.ok(await did(squat.id, 1), 'the set is still on the screen after closing the page');
    mode = 'ok'; await p.eval("window.dispatchEvent(new Event('online')); 1"); await landedOnce(1);
    assert.deepEqual([landed().at(-1).body.setIdx, landed().at(-1).body.reps], [1, 6]);
    await p.until("!document.body.innerText.includes('No signal.')", 'the line goes away');
    assert.equal(await p.eval("Object.keys(localStorage).filter((k) => k.startsWith('gym:out:')).length"), 0);
  },
  async 'signed out: the password goes in right there and the set saves'() {
    await fresh(); mode = 'locked';
    await p.tap(setBtn(squat.id, 1));
    await p.until("document.querySelector('.save-blocked input[type=password]')", 'the password box');
    await p.tap('.save-blocked input'); await p.type('x'); await p.tap({ text: 'Unlock and save' });
    await landedOnce(1); assert.ok(unlocked);
    await p.until("!document.querySelector('.save-blocked')", 'the box goes away');
  },
  async 'a set the server holds with other numbers: told which, and those are shown (note 127)'() {
    await fresh(); mode = 'taken'; held = { weight: 77.5, reps: 9, done: true };
    await p.tap(setBtn(squat.id, 1));
    await p.until("document.querySelector('[role=alert]')?.innerText.includes('77.5 × 9')", 'the hint with the numbers');
    assert.match(await p.text(setBtn(squat.id, 1)), /^9 77.5 kg/);
    mode = 'ok'; await p.tap(setBtn(squat.id, 1)); await p.tap({ text: '8', in: '.gym-reps', exact: true }); await landedOnce(1);
    assert.deepEqual([landed()[0].body.weight, landed()[0].body.reps], [77.5, 8]);
  },
  async 'sets from another screen are there when the page opens, a swap included'() {
    const at = new Date(Date.now() - 6e5).toISOString();
    db.saved = [{ exercise_id: squat.id, exercise_name: squat.name, set_idx: 1, weight: 85, reps: 6, done: true, day: 'w1', at },
      { exercise_id: raise.backup.id, exercise_name: raise.backup.name, set_idx: 1, weight: 8, reps: 12, done: true, swapped_from: raise.id, day: 'w1', at }];
    db.workouts = [{ date: DATE, day: 'w1', ended: false, sets: 2 }];
    await fresh();
    assert.match(await p.text(setBtn(squat.id, 1)), /^6 85 kg/); assert.match(await card(raise.backup.id), new RegExp(raise.backup.name));
    assert.match(await next(), new RegExp(`Now, set 2 of 3 ${squat.name}, 85 ×`), 'and the weight he used stays');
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
    const c = await card(squat.id);
    if (daysAgo(1) >= program.countFrom) { assert.match(c, /85 kg/); assert.match(c, /Up from last time/); }
    await p.tap({ text: 'How to', in: `[data-lift="${squat.id}"]` });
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
    await p.tap({ text: 'Fix or add a set' }); assert.ok(await did(squat.id, 1));
    await p.tap(setBtn(squat.id, 2)); await landedOnce(2);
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
      await fresh(); assert.match(await card(squat.id), /75 kg/, 'the number is the same for everybody');
      assert.ok(!/knee hurt/i.test(await p.eval('document.documentElement.outerHTML')));
      await fresh('/gym/log'); await p.tap('.past summary'); assert.match(await p.text('.past'), /80 × 7/);
      assert.ok(!/knee hurt/i.test(await p.eval('document.documentElement.outerHTML')));
    } finally { signedIn = true; }
    await fresh(); assert.match(await p.text('.gym-review'), /your knee hurt/); assert.match(await card(squat.id), /Your knee hurt\./, 'and the reason is under the weight');
    await p.tap({ text: 'How to', in: `[data-lift="${squat.id}"]` }); assert.match(await p.text('dialog'), /Your knee hurt/);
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
    await fresh(); await p.tap('#stop-3 .gym-stop-head');
    assert.match(await p.text(setBtn(carry.id, 1)), /^40 sec/);
    await p.tap(setBtn(carry.id, 1)); assert.match(await p.text('.gym-reps'), /35 40 45/);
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
          const box = e.matches('.gym-kg input') ? e.closest('label').getBoundingClientRect() : r;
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
      for (let i = 0; i < 4; i++) { if (i) await p.tap(`#stop-${i} .gym-stop-head`); await look(`${d} stop ${i + 1}`); }
      await p.tap(setBtn(lifts(d).at(-2).id, 1)); await look(`${d} with the bar open`);
      await p.tap({ text: 'Swap' }); await p.tap('#gym-find'); await p.type('press'); await look(`${d} swap`); await p.key('Escape');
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
