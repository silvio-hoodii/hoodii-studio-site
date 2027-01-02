#!/usr/bin/env node
/* NO SET IS LOST OR DOUBLED, whatever the signal does. Thousands of made-up workouts on a bad phone.
 *
 *   node scripts/gym-stress.mjs                    1,200 workouts on 4 processes
 *   node scripts/gym-stress.mjs --runs 5000 --from 1
 *   node scripts/gym-stress.mjs --seed 1234        one workout, step by step
 *   node scripts/gym-stress.mjs --selftest         breaks the save code on purpose, one way at a time, and must notice each
 *
 * WHAT IS REAL: use-saves.ts, outbox.ts, session.mts, the three write routes and db.ts, loaded from this repo as they are,
 * on a real Postgres that lives in memory (PGlite). His log cannot be reached: no address is read anywhere here.
 * WHAT IS MADE UP: the clock, the phone's storage, the network, React (30 lines below), and the page around the queue.
 * The page is a copy of `post`, `takeBack`, `onRefused`, `finish` and `check` in GymApp.tsx; `PAGE_LINES` fails the run when
 * the lines it was copied from are no longer in that file.
 *
 * WHAT IS CHECKED once the signal is back and every page had ten minutes: nothing is still owed; each set holds his last tap, or
 * he was told it does not; no row nobody tapped; no "Saved" over a set the server lacks; a page opened again shows the same
 * sets; each note is there once; Finish pressed last ends the workout, and training after a Finish leaves it open.
 *
 * PGlite is not a dependency of the site: it is in %LOCALAPPDATA%\HOODII\pglite (`npm install @electric-sql/pglite` there puts it back),
 * or --pglite <node_modules folder>. Built 2026-12-30. */
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { spawn } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const PG = opt('--pglite', process.env.GYM_PGLITE || join(process.env.LOCALAPPDATA ?? '', 'HOODII', 'pglite', 'node_modules'));

/* ---- the page this model was copied from ---- */
const PAGE_LINES = [
  'const ms = nowMs(), num = numberOf(state, p.id, p.extra, i, l.id), k = `set:${date}:${l.id}:${num}`;',
  'const first = ui.first[k] ?? (isDone(cur) && cur.ex === l.id ? 0 : ms);',
  '...(first ? { ifEmptyAt: new Date(first).toISOString() } : {}),',
  'const s = merge(now, readJson<DayState>(logKey(date)) ?? NOTHING);',
  'return ready ? merge(server, readJson<DayState>(logKey(date)) ?? NOTHING) : server;',
  'setUi((u) => ({ ...u, first: { ...u.first, [r.key]: 0 } }));',
  'drop(`finish:${date}:${key}`);',
  "await saveFinish(`finish:${date}:${key}`, '/gym/api/finish', { date, day: key, status: 'finished' });",
  'const k = post(p, i, l, null, null, false);',
  'if (there) setState((s) => merge(s, there));',
];

/* ---- loading the real files with a made-up world around them ---- */
const SRC = {
  outbox: 'src/app/gym/outbox.ts', saves: 'src/app/gym/use-saves.ts', session: 'src/lib/gym/session.mts', end: 'src/lib/gym/session-end.mts',
  kinds: 'src/lib/gym/note-kinds.ts', db: 'src/lib/gym/db.ts', set: 'src/app/gym/api/set/route.ts', note: 'src/app/gym/api/note/route.ts', finish: 'src/app/gym/api/finish/route.ts',
};
/* Ways to break it, each a fault this code has a line against. The selftest wants every one noticed. */
const BREAKS = {
  'the later arrival wins, not the later tap': ['db', "and (excluded.tapped_at is null or excluded.tapped_at >= coalesce(gym_set.tapped_at, gym_set.logged_at, '-infinity'::timestamptz))", ''],
  'a tap is not kept on the phone before it is sent': ['saves', 'setOnPhone(keep(p));\n    const before', 'const before'],
  'what a closed page left is never sent': ['saves', 'if (left.length) void retry();', '', '    adopt();\n', ''], /* `adopt` alone would repair this one and the next but one */
  'an answer to the old numbers clears the new ones': ['saves', 'if (cur && cur.body !== sent.body) return;', '', '    adopt();\n', ''],
  'a Finish goes before its sets': ['saves', ".sort((a, b) => Number(a.startsWith('finish:')) - Number(b.startsWith('finish:')))", ".sort((a, b) => Number(b.startsWith('finish:')) - Number(a.startsWith('finish:')))", "if (k.startsWith('finish:') && [...pending.current.keys()].some((x) => /^(set|extra):/.test(x))) { all = false; continue; }", ''],
  'a note sent twice is two notes': ['note', "clientKey: typeof b?.clientKey === 'string' && b.clientKey && b.clientKey.length <= 500 ? b.clientKey : null", 'clientKey: null'],
  'no second try by itself': ['saves', 'const every = error ? setInterval(again, 60_000) : undefined;', 'const every = undefined;', "window.addEventListener('online', again);", ''],
  'a page in front leaves what another page kept': ['saves', '    adopt();\n', ''],
  'a Finish does not say when he pressed it': ['saves', "p.key.startsWith('finish:') && p.at ?", 'false ?'],
  'another page goes over a set it never showed': ['db', "or coalesce(gym_set.tapped_at, gym_set.logged_at) >= ${s.ifEmptyAt ?? null}::timestamptz)", 'or true)'],
};
function compile(broken) {
  const out = {};
  for (const [name, file] of Object.entries(SRC)) {
    let ts = readFileSync(join(ROOT, file), 'utf8').replace(/\r\n/g, '\n');
    if (broken && BREAKS[broken][0] === name) for (let i = 1; i < BREAKS[broken].length; i += 2) {
      if (!ts.includes(BREAKS[broken][i])) throw new Error(`selftest "${broken}": the line it breaks is not in ${file}`);
      ts = ts.replace(BREAKS[broken][i], () => BREAKS[broken][i + 1]);
    }
    let js = stripTypeScriptTypes(ts, { mode: 'transform' });
    const names = [];
    js = js.replace(/^\s*(['"])use client\1;?/m, '').replace(/^import\s+(['"])[^'"]+\1;?/gm, '')
      .replace(/^import\s+\{([^}]*)\}\s+from\s+(['"])([^'"]+)\2;?/gm, (_, what, q, from) => `const {${what.replace(/\sas\s/g, ': ')}} = __need(${JSON.stringify(from)});`)
      .replace(/^export\s+(async function|function|const|let|class)\s+([A-Za-z_$][\w$]*)/gm, (_, kind, n) => { names.push(n); return `${kind} ${n}`; });
    if (/^(import|export)\s/m.test(js)) throw new Error(`${file}: an import or export this loader does not know`);
    out[name] = `${js}\nreturn { ${names.join(', ')} };`;
  }
  return out;
}
const load = (code, env) => { const k = Object.keys(env); return new Function(...k, code)(...k.map((x) => env[x])); };

/* ---- chance, the same every time for one number ---- */
function dice(seed) {
  let a = seed >>> 0;
  const next = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { next, int: (n) => Math.floor(next() * n), of: (l) => l[Math.floor(next() * l.length)], is: (p) => next() < p };
}
const hash = (s) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };

/* ---- his plan, made up: three places, each with a stand-in, and two lifts he can add ---- */
const PLAN = { key: 'w1', title: 'Squat day', blocks: [{ lifts: [{ id: 'squat' }, { id: 'raise' }] }, { lifts: [{ id: 'row' }] }] };
const PLACES = ['squat', 'raise', 'row'], OTHER = { squat: 'hack', raise: 'fly', row: 'pulldown' }, ADDED = ['curl', 'hack'];

/** Thirty lines of React: enough for one hook that keeps refs, state and effects. */
function host(make, args) {
  const cells = []; let i = 0, dead = false, again = false, running = false, value; const React = {};
  const changed = (a, b) => !a || !b || a.length !== b.length || a.some((x, n) => !Object.is(x, b[n]));
  React.useRef = (v) => { const n = i++; return (cells[n] ??= { current: v }); };
  React.useState = (v) => { const n = i++; const c = (cells[n] ??= { v: typeof v === 'function' ? v() : v }); c.set ??= (x) => { const nv = typeof x === 'function' ? x(c.v) : x; if (!Object.is(nv, c.v)) { c.v = nv; draw(); } }; return [c.v, c.set]; };
  React.useCallback = (f, d) => { const n = i++; const c = cells[n]; if (!c || changed(c.d, d)) cells[n] = { f, d }; return cells[n].f; };
  React.useEffect = (f, d) => { const n = i++; const c = (cells[n] ??= {}); if (changed(c.d, d)) { c.d = d; c.todo = f; } };
  function draw() {
    if (dead) return; if (running) { again = true; return; }
    running = true;
    do { again = false; i = 0; value = make(React)(args()); for (const c of cells) if (c?.todo) { const f = c.todo; c.todo = null; c.off?.(); c.off = f() ?? null; } } while (again);
    running = false;
  }
  return { draw, get value() { return value; }, stop() { dead = true; for (const c of cells) c?.off?.(); } };
}

async function world(code, pg, seed, plan, talk) {
  const START = Date.parse('2027-01-04T15:00:00Z');
  let now = START, order = 0, dbBusy = 0, net = 'good', sends = 0;
  const line = []; // what happens next: { at, n, fn, tab }
  const later = (ms, fn, tab) => { const e = { at: now + Math.max(0, ms), n: order++, fn, tab }; line.push(e); return e; };
  const cancel = (e) => { const i = line.indexOf(e); if (i >= 0) line.splice(i, 1); };
  const say = (s) => { if (talk) console.log(`  ${((now - START) / 1000).toFixed(1).padStart(8)} s  ${s}`); };
  const calm = async () => { for (let quiet = 0; quiet < 2;) { await new Promise((r) => setImmediate(r)); quiet = dbBusy ? 0 : quiet + 1; } };
  async function pass(ms) {
    const end = now + ms;
    for (;;) {
      let e = null; for (const x of line) if (x.at <= end && (!e || x.at < e.at || (x.at === e.at && x.n < e.n))) e = x;
      if (!e) break;
      cancel(e); now = Math.max(now, e.at);
      if (e.tab?.closed) continue;
      e.fn(); await calm();
    }
    now = end;
  }
  const dateAt = (off) => class extends Date { constructor(...a) { if (a.length) super(...a); else super(now + off()); } static now() { return now + off(); } };

  /* ---- the server: the real routes on the real statements ---- */
  const raw = (s) => ({ raw: s });
  function sql(parts, ...vals) {
    let text = parts[0]; const params = [];
    vals.forEach((v, i) => { if (v && typeof v === 'object' && 'raw' in v) text += v.raw; else { params.push(v ?? null); text += `$${params.length}`; } text += parts[i + 1]; });
    dbBusy++;
    const p = pg.query(text.replace(/\bnow\(\)/g, `'${new Date(now).toISOString()}'::timestamptz`), params.map((v) => (v === null ? null : String(v))), { serializers: AS_TEXT })
      .then((r) => r.rows).finally(() => { dbBusy--; });
    p.catch(() => {});
    return p;
  }
  sql.unsafe = raw;
  const ServerDate = dateAt(() => 0), sEnv = { Date: ServerDate, setTimeout: (f, ms) => later(ms, f), process: { env: { GYM_DATABASE_URL: 'made-up' } } };
  const end = load(code.end, { Date: ServerDate }), kinds = load(code.kinds, {});
  const db = load(code.db, { ...sEnv, __need: (f) => ({ '@neondatabase/serverless': { neon: () => sql, neonConfig: {} }, './note-kinds': kinds, './session-end.mts': end })[f] });
  const NextResponse = { json: (body, o) => ({ status: o?.status ?? 200, body }) };
  const rEnv = { ...sEnv, __need: (f) => ({ 'next/server': { NextResponse }, '@/lib/gym/session-end.mts': end, '@/lib/gym/db': db, '@/lib/gym/note-kinds': kinds })[f] };
  const route = { '/gym/api/set': load(code.set, rEnv).POST, '/gym/api/note': load(code.note, rEnv).POST, '/gym/api/finish': load(code.finish, rEnv).POST };
  const faults = [];

  /* ---- the way there and back ---- */
  const seen = new Map();
  function fetchFor(tab) {
    return (url, o) => new Promise((yes, no) => {
      const body = JSON.parse(o.body), nth = (seen.get(o.body.length + url) ?? 0) + 1; seen.set(o.body.length + url, nth); sends++;
      const d = dice(hash(`${seed}:${url}:${nth}:${sends}`));
      let open = true; const settle = (f) => { if (open && !tab.closed) { open = false; f(); } };
      if (o.signal) o.signal.on = () => settle(() => no(new DOMException('slow', 'TimeoutError')));
      const land = (ms, after) => later(ms, async () => {
        dbBusy++;
        try {
          const r = await route[url]({ json: async () => body });
          if (r.status === 500) faults.push(`${url} answered 500: ${r.body.error}`);
          say(`server: ${url.slice(9)} ${brief(body)} -> ${r.status}`); after?.(r);
        } finally { dbBusy--; }
      });
      const reply = (r) => settle(() => yes({ status: r.status, ok: r.status < 400, json: async () => r.body }));
      const what = net === 'none' ? (d.is(0.7) ? 'refused' : 'gone') : net === 'bad' ? d.of(['fine', 'slow', 'gone', 'answer lost', 'very late', 'error', 'error after', 'refused']) : 'fine';
      if (what === 'refused') later(20, () => settle(() => no(new TypeError('Failed to fetch'))));
      else if (what === 'gone') { /* nothing arrives, nothing comes back */ }
      else if (what === 'answer lost') land(200 + d.int(3000));
      else if (what === 'very late') land(10_000 + d.int(80_000), (r) => later(100, () => reply(r)));
      else if (what === 'slow') land(500 + d.int(9000), (r) => later(d.int(5000), () => reply(r)));
      else if (what === 'error') later(300, () => reply({ status: 503, body: {} }));
      else if (what === 'error after') land(300, () => later(100, () => reply({ status: 502, body: {} })));
      else land(30 + d.int(250), (r) => later(20 + d.int(200), () => reply(r)));
    });
  }
  const brief = (b) => (b.setIdx ? `${b.exerciseId} ${b.setIdx}: ${b.weight}x${b.reps}` : b.body ?? b.day ?? '');

  /* ---- a device and its pages ---- */
  function device(name) {
    const m = new Map(), D = { name, off: 0, tabs: [], full: false, cap: 0 }, size = () => [...m].reduce((a, [k, v]) => a + k.length + v.length, 0);
    /* Full: what is there may be written again at its size, nothing more. */
    D.fill = (yes) => { D.full = yes; D.cap = size(); };
    D.localStorage = { get length() { return m.size; }, key: (i) => [...m.keys()][i] ?? null, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { if (D.full && size() - (m.get(k)?.length ?? -k.length) + String(v).length > D.cap) throw new Error('full'); m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); }, keys: () => [...m.keys()] };
    return D;
  }
  const session = load(code.session, {});
  const { merge, fromSaved, numberOf, posOf, isDone } = session;
  const taps = [], unseen = [], told = [], notes = []; let lastAct = null;

  async function open(D) {
    if (net === 'none') { say(`${D.name}: no signal, the page does not open`); return null; }
    const tab = { D, closed: false, visible: true, listeners: {}, noticed: [] };
    const PhoneDate = dateAt(() => D.off), nowMs = () => PhoneDate.now();
    const today = new Date(now - 6 * 3600e3).toISOString().slice(0, 10);
    dbBusy++;
    const back = await db.getCarriedSession(today), date = back?.date ?? today;
    const [rows, ended] = await Promise.all([db.getSessionForHydrate(date), db.getEndedDays(date)]);
    dbBusy--;
    const read = (k) => { try { return JSON.parse(D.localStorage.getItem(k) ?? 'null'); } catch { return null; } }, write = (k, v) => { try { D.localStorage.setItem(k, JSON.stringify(v)); } catch { /* full */ } };
    const logKey = `gym:log2:${date}`, uiKey = `gym:ui2:${date}`, NOTHING = { rows: {}, extras: {} };
    const saved = rows.map((r) => ({ exerciseId: r.exercise_id, name: r.exercise_name ?? r.exercise_id, idx: Number(r.set_idx), w: r.weight == null ? null : Number(r.weight), r: r.reps == null ? null : Number(r.reps), done: !!r.done, swappedFrom: r.swapped_from, day: r.day, at: r.at ? new Date(r.at).getTime() : 0 }));
    Object.assign(tab, { date, finished: ended.some((e) => e.day === PLAN.key), state: merge(fromSaved(PLAN, saved), read(logKey) ?? NOTHING), ui: { first: {}, ...(read(uiKey) ?? {}) } });
    for (const k of D.localStorage.keys()) if (/^gym:(ui2|log2|said2):/.test(k) && !k.endsWith(date)) D.localStorage.removeItem(k);
    const setUi = (f) => { tab.ui = f(tab.ui); write(uiKey, tab.ui); };
    const mark = (place, idx, mk, extra) => {
      const s = merge(tab.state, read(logKey) ?? NOTHING), side = extra ? 'extras' : 'rows', row = [...(s[side][place] ?? [])];
      while (row.length < idx) row.push(null); row[idx - 1] = mk;
      tab.state = { ...s, [side]: { ...s[side], [place]: row } }; write(logKey, tab.state);
    };
    const onRefused = (r) => {
      const b = r.body; told.push({ key: r.key, body: b, held: r.held, status: r.status }); say(`${D.name}: TOLD ${r.key} was refused, it holds ${JSON.stringify(r.held)}`);
      if (r.key.startsWith('finish:')) { if (b.date === date) tab.finished = false; return; }
      if (r.key.startsWith('note:') || b.date !== date || !b.exerciseId || !b.setIdx) return;
      const inPlan = PLACES.includes(b.swappedFrom ?? b.exerciseId), h = r.held;
      mark(b.swappedFrom && inPlan ? b.swappedFrom : b.exerciseId, posOf(b.setIdx), { ex: b.exerciseId, name: b.exerciseId, w: h?.weight ?? null, r: h?.reps ?? null, done: !!h && ((h.reps ?? 0) > 0 || !!h.done), at: nowMs(), n: b.setIdx }, !inPlan);
      setUi((u) => ({ ...u, first: { ...u.first, [r.key]: 0 } }));
    };
    const on = (t, f) => (tab.listeners[t] ??= new Set()).add(f), off = (t, f) => tab.listeners[t]?.delete(f);
    const env = {
      Date: PhoneDate, localStorage: D.localStorage, fetch: fetchFor(tab), DOMException, window: { addEventListener: on, removeEventListener: off },
      document: { addEventListener: on, removeEventListener: off, get visibilityState() { return tab.visible ? 'visible' : 'hidden'; } },
      setInterval: (f, ms) => { const h = {}; const go = () => { h.e = later(ms, () => { go(); f(); }, tab); }; go(); return h; }, clearInterval: (h) => { if (h?.e) cancel(h.e); },
      AbortSignal: { timeout: (ms) => { const s = {}; later(ms, () => s.on?.(), tab); return s; } },
    };
    const outbox = load(code.outbox, env);
    const wrong = () => onRefused, H = host((React) => load.hook ?? (tab.hook ??= load(code.saves, { ...env, __need: (f) => (f === 'react' ? React : outbox) }).useSaves), () => ({ onRefused: wrong(), onOld: () => {}, date, on: true }));
    tab.fire = (t) => { for (const f of [...(tab.listeners[t] ?? [])]) f(); };
    tab.check = () => { const there = read(logKey); if (there) tab.state = merge(tab.state, there); };
    H.draw(); tab.q = () => H.value;
    tab.close = () => { tab.closed = true; H.stop(); D.tabs = D.tabs.filter((x) => x !== tab); };
    const key = (d) => `finish:${d}:${PLAN.key}`;
    tab.post = (place, extra, i, ex, w, r, done) => {
      const ms = nowMs(), num = numberOf(tab.state, place, extra, i, ex), k = `set:${date}:${ex}:${num}`, touched = tab.ui.first[k] != null;
      const cur = (extra ? tab.state.extras : tab.state.rows)[place]?.[i - 1], first = tab.ui.first[k] ?? (isDone(cur) && cur.ex === ex ? 0 : ms);
      if (tab.ui.first[k] == null) setUi((u) => ({ ...u, first: { ...u.first, [k]: first } }));
      /* Another page's set, which this one is not showing: replaced only if one of the two is told. */
      const was = taps.findLast((y) => y.key === k); if (done && was?.done && was.page !== tab && !(isDone(cur) && cur.ex === ex) && (was.w !== w || was.r !== r)) unseen.push({ k, was: { ...was }, touched, D: D.name });
      mark(place, i, { ex, name: ex, w, r, done, at: ms, n: num }, extra);
      taps.push({ key: k, date, ex, num, w, r, done, at: now, D: D.name, full: D.full, page: tab }); /* New numbers on a set he had done are a correction: it keeps its time and does not open a finished workout. */
      lastAct = { what: !done ? 'undo' : isDone(cur) && cur.ex === ex ? 'fix' : 'set', date, at: now };
      say(`${D.name}: ${done ? 'save' : 'take back'} ${ex} set ${num}${done ? `: ${w}x${r}` : ''}`);
      void tab.q().save(k, '/gym/api/set', { date, day: PLAN.key, dayTitle: PLAN.title, exerciseId: ex, exerciseName: ex, setIdx: num, weight: w, reps: r, done, swappedFrom: !extra && place !== ex ? place : null, suggW: null, suggR: null, ...(first ? { ifEmptyAt: new Date(first).toISOString() } : {}) });
      if (done) { tab.q().drop(key(date)); tab.finished = false; }
      return k;
    };
    tab.finish = () => { tab.finished = true; lastAct = { what: 'finish', date, at: now, full: D.full }; say(`${D.name}: Finish`); void tab.q().finish(key(date), '/gym/api/finish', { date, day: PLAN.key, status: 'finished' }); };
    tab.note = (text) => { if (!D.full) notes.push(text); say(`${D.name}: note "${text}"`); void tab.q().save(`note:${date}:${nowMs()}:${notes.length}`, '/gym/api/note', { date, day: PLAN.key, dayTitle: PLAN.title, body: text }); };
    for (const t of D.tabs) t.visible = false;
    D.tabs.push(tab); say(`${D.name}: page opened for ${date}${tab.finished ? ', finished' : ''}`);
    return tab;
  }
  const front = (D) => D.tabs.find((t) => t.visible);
  function show(t) { for (const x of t.D.tabs) if (x !== t && x.visible) { x.visible = false; x.fire('visibilitychange'); } t.visible = true; t.check(); t.fire('visibilitychange'); }

  /* ---- the workout ---- */
  const phone = device('phone'), laptop = device('laptop'), all = [phone, laptop];
  await open(phone); await calm();
  for (const s of plan) {
    const D = s.laptop ? laptop : phone, t = front(D);
    if (s.do === 'wait') await pass(s.ms);
    else if (s.do === 'net') { const was = net; net = s.net; say(`signal: ${net}`); if (was === 'none' && net !== 'none') for (const d of all) for (const x of d.tabs) { x.check(); x.fire('online'); } }
    else if (s.do === 'clock') { phone.off = s.ms; say(`the phone's clock is ${s.ms / 1000} s off`); }
    else if (s.do === 'full') { phone.fill(s.full); say(`phone storage ${s.full ? 'full' : 'fine'}`); }
    else if (s.do === 'open') { if (!t) await open(D); }
    else if (s.do === 'second') { if (D.tabs.length < 2) await open(D); }
    else if (!t) continue;
    else if (s.do === 'close') { say(`${D.name}: page closed`); t.close(); if (D.tabs[0]) show(D.tabs[0]); }
    else if (s.do === 'switch') { const o = D.tabs.find((x) => x !== t); if (o) { say(`${D.name}: the other page`); show(o); } }
    else if (s.do === 'hide') { t.visible = false; t.fire('visibilitychange'); await pass(s.ms); show(t); }
    else if (s.do === 'finish') { if (Object.values(t.state.rows).flat().some(isDone)) t.finish(); }
    else if (s.do === 'note') t.note(`note ${s.n}`);
    else {
      const place = s.do === 'extra' ? ADDED[s.a % 2] : PLACES[s.a], extra = s.do === 'extra', row = (extra ? t.state.extras : t.state.rows)[place] ?? [];
      if (s.do === 'set' || s.do === 'extra') { let i = 0; while (isDone(row[i])) i++; if (i < 5) { t.last = { place, extra, i: i + 1, ex: s.swap && !extra ? OTHER[place] : place }; t.post(place, extra, i + 1, t.last.ex, s.w, s.r, true); } }
      else if (s.do === 'fix') { const i = row.findIndex(isDone); if (i >= 0) t.post(place, extra, i + 1, row[i].ex, s.w, s.r, true); }
      else if (s.do === 'undo' && t.last) { t.post(t.last.place, t.last.extra, t.last.i, t.last.ex, null, null, false); t.last = null; }
    }
    await calm(); if (s.do !== 'wait') await pass(350); /* no thumb is faster: GymApp holds the button that long */
  }
  /* ---- the signal comes back, and every page gets ten minutes ---- */
  say('--- the signal is back');
  net = 'good'; phone.fill(false);
  for (const D of all) { if (!D.tabs.length && D.localStorage.keys().some((k) => k.startsWith('gym:out:'))) await open(D); }
  for (const D of all) for (const t of D.tabs) t.fire('online');
  await calm(); await pass(10 * 60e3);
  const idle = all.filter((D) => front(D)?.q().owed.size).map((D) => `NO SECOND TRY: ten minutes of signal with the page open, and the ${D.name} still owes ${[...front(D).q().owed].join(', ')}`);
  for (const D of all) if (front(D)) { show(front(D)); await calm(); }
  await pass(2 * 60e3);

  /* ---- is it all there? ---- */
  const bad = [...faults, ...idle];
  /* Late is not lost: what still waits is counted, then the page is opened the way he will next time. */
  const waits = all.filter((D) => D.localStorage.keys().some((k) => k.startsWith('gym:out:')));
  for (const D of waits) { bad.push(`WAITS: ${D.localStorage.keys().filter((k) => k.startsWith('gym:out:')).map((k) => k.slice(8)).join(', ')} stays on the ${D.name} until the page is opened again`); say(`--- ${D.name}: opened again`); for (const t of [...D.tabs]) t.close(); await open(D); await calm(); }
  if (waits.length) await pass(5 * 60e3);
  dbBusy++; const sets = (await pg.query('select date, exercise_id, set_idx, weight::float8 as w, reps::float8 as r, done from gym_set')).rows, gotNotes = (await pg.query('select body from gym_note')).rows; dbBusy--;
  const rowOf = new Map(sets.map((r) => [`set:${r.date}:${r.exercise_id}:${r.set_idx}`, r]));
  const same = (row, x) => !!row && (row.w ?? null) === (x.w ?? null) && (row.r ?? null) === (x.r ?? null) && !!row.done === !!x.done;
  for (const D of all) for (const k of D.localStorage.keys()) if (k.startsWith('gym:out:')) bad.push(`still owed on the ${D.name}: ${k.slice(8)}`);
  const byKey = Map.groupBy(taps, (x) => x.key);
  for (const [k, l] of byKey) {
    const x = l.at(-1), row = rowOf.get(k);
    if (same(row, x)) continue;
    const t = told.findLast((y) => y.key === k && (y.body.weight ?? null) === x.w && (y.body.reps ?? null) === x.r);
    if (t && row && l.some((y) => same(row, y))) continue;
    /* A full phone keeps nothing, and the page says so (onPhone): closed before it was sent, it is gone. */
    if (l.some((y) => y.full)) continue;
    bad.push(`LOST: ${k} should hold ${x.done ? `${x.w}x${x.r}` : 'nothing'}, holds ${row ? `${row.w}x${row.r}` : 'no row'}${t ? ' (he was told)' : ', and nobody told him'}`);
  }
  /* Not when the first page tapped it again afterwards: his last word is there. Not when the phone was full and kept nothing. */
  for (const { k, was, touched, D } of unseen) if (!was.full && taps.findLast((y) => y.key === k).D !== was.D && !told.some((y) => y.key === k)) bad.push(`${touched || taps.filter((y) => y.key === k && y.D === D).length > 1 ? 'REPLACED ON THE WAY BACK' : 'REPLACED UNSEEN'}: ${k} held ${was.w}x${was.r} from another page, and nobody was told`);
  for (const k of rowOf.keys()) if (!byKey.has(k)) bad.push(`a row nobody tapped: ${k}`);
  for (const n of notes) { const c = gotNotes.filter((x) => x.body === n).length; if (c !== 1) bad.push(`"${n}" is there ${c} times`); }
  for (const D of all) for (const t of D.tabs) {
    if (t.visible && t.q().owed.size) bad.push(`${D.name}: the page still says it owes ${[...t.q().owed].join(', ')}`);
    if (!t.visible) continue;
    for (const side of ['rows', 'extras']) for (const row of Object.values(t.state[side])) row.forEach((m, i) => {
      const k = `set:${t.date}:${m?.ex}:${m?.n ?? i + 1}`, row = rowOf.get(k), l = byKey.get(k) ?? [];
      if (!isDone(m) || same(row, { w: m.w, r: m.r, done: true }) || l.some((y) => y.full)) return;
      if (l.at(-1)?.D !== D.name) return; /* changed on the other machine since; this page was not opened again */
      const last = l.at(-1), refused = told.findLast((y) => y.key === k && (y.body.weight ?? null) === last.w && (y.body.reps ?? null) === last.r);
      bad.push(refused ? `TOLD, THEN CHANGED: ${m.ex} set ${m.n}: he was told it holds ${m.w}x${m.r}, then his older undo from the other page arrived` : same(row, last) ? `OLD NUMBER: the ${D.name} shows ${m.ex} set ${m.n}: ${m.w}x${m.r}, the server has his newer one` : `FALSE SAVED: the ${D.name} shows ${m.ex} set ${m.n}: ${m.w}x${m.r} as saved, the server does not have it`);
    });
  }
  if (lastAct?.what === 'finish' || lastAct?.what === 'set') {
    const [s] = (await pg.query('select status, finished_at from gym_session where date = $1', [lastAct.date])).rows, ended = (await db.getEndedDays(lastAct.date)).length > 0;
    const performed = sets.some((r) => r.date === lastAct.date && (r.r ?? 0) > 0);
    if (lastAct.what === 'finish' && performed && told.some((x) => x.key.startsWith('finish:') && x.body.date === lastAct.date)) bad.push('FINISH REFUSED: his sets were on their way and he was told there is nothing to finish');
    if (lastAct.what === 'finish' && performed && !lastAct.full && !told.some((x) => x.key.startsWith('finish:')) && s?.status !== 'finished') bad.push('FINISH: he pressed it last and the workout is still open');
    if (lastAct.what === 'finish' && performed && s?.status === 'finished' && !ended) bad.push('FINISH: ended, but the page would offer Finish again');
    const x = taps.at(-1), refused = told.some((y) => y.key === x?.key && y.body.weight === x.w && y.body.reps === x.r);
    if (lastAct.what === 'set' && ended && !refused) bad.push('REOPEN: he trained after Finish and the workout reads as ended');
  }
  for (const D of all) for (const t of [...D.tabs]) t.close();
  return { bad, taps: taps.length, sends, told: told.length };
}

const LEVELS = [
  /* Everyday: one phone, one page. */ { name: 'one page', odds: { set: 34, fix: 8, undo: 6, extra: 6, finish: 5, note: 4, wait: 30, net: 12, close: 5, open: 7, hide: 4 } },
  /* Two pages and a second machine. */ { name: 'two pages', odds: { set: 32, fix: 8, undo: 6, extra: 6, finish: 5, note: 4, wait: 28, net: 12, close: 4, open: 6, hide: 4, second: 6, switch: 9, laptop: 4 } },
  /* A phone whose clock moves, or that is full. */ { name: 'odd phone', odds: { set: 32, fix: 8, undo: 6, extra: 6, finish: 5, note: 4, wait: 28, net: 12, close: 4, open: 6, hide: 4, clock: 5, full: 3 } },
];
/* KNOWN AND SMALL, none of them loses a set. Printed every time, red only when a kind shows up where it is not listed. Take a line out
 * once the app no longer does it. */
const KNOWN = {
  'TOLD, THEN CHANGED': ['two pages'], /* undone in one page without signal, done again in the other: 3 in 4,000 */
  'REPLACED ON THE WAY BACK': ['two pages'], // the phone pressed that set twice (saved again, or from a second page of its own) and the laptop once in between: 4 in 4,000
  'OLD NUMBER': ['odd phone'], /* the phone's clock went back between two taps on one set: until the next opening */
};
const isKnown = (level, b) => !!KNOWN[b.split(':')[0]]?.includes(level);
function script(seed) {
  const d = dice(seed), level = LEVELS[seed % LEVELS.length], bag = Object.entries(level.odds).flatMap(([k, n]) => Array(n).fill(k)), out = [];
  let n = 0;
  for (let i = 0, N = 12 + d.int(40); i < N; i++) {
    const k = d.of(bag), w = 20 + 2.5 * d.int(30), r = 1 + d.int(14), a = d.int(3), side = level.name === 'two pages' && d.is(0.15);
    if (k === 'wait') out.push({ do: k, ms: d.of([350, 900, 2000, 7000, 16_000, 45_000, 100_000, 200_000]) });
    else if (k === 'net') out.push({ do: k, net: d.of(['good', 'bad', 'bad', 'none', 'none']) });
    else if (k === 'clock') out.push({ do: k, ms: d.of([0, -30_000, 30_000, -120_000, 120_000, -200_000]) });
    else if (k === 'full') out.push({ do: k, full: d.is(0.6) });
    else if (k === 'note') out.push({ do: k, n: ++n });
    else if (k === 'laptop') out.push({ do: 'open', laptop: true });
    else if (k === 'hide') out.push({ do: k, ms: d.of([1000, 20_000, 70_000]) });
    else out.push({ do: k, w, r, a, swap: d.is(0.2), laptop: side });
  }
  return out;
}
let AS_TEXT;
async function database() {
  const { PGlite, types } = await import(pathToFileURL(join(PG, '@electric-sql/pglite/dist/index.js')).href);
  /* Every value goes as text, as the site's own driver sends it. */
  AS_TEXT = Object.fromEntries(Object.values(types).filter((x) => typeof x === 'number').map((t) => [t, (v) => String(v)]));
  const pg = await PGlite.create();
  await pg.exec(readFileSync(join(ROOT, 'content/gym/schema.sql'), 'utf8'));
  return pg;
}
const empty = (pg) => pg.exec('truncate gym_set, gym_session, gym_note restart identity');

function pageCheck() {
  const page = readFileSync(join(ROOT, 'src/app/gym/GymApp.tsx'), 'utf8'), gone = PAGE_LINES.filter((l) => !page.includes(l));
  if (gone.length) { console.log(`RED. GymApp.tsx changed where this test copies it. Bring the model in line, then PAGE_LINES:\n  ${gone.join('\n  ')}`); process.exit(1); }
}

/* ---- one process ---- */
async function some(from, count, broken, stopAtFirst) {
  const code = compile(broken), pg = await database(), out = { runs: 0, taps: 0, sends: 0, told: 0, failed: [] };
  for (let s = from; s < from + count; s++) {
    await empty(pg); const r = await world(code, pg, s, script(s));
    out.runs++; out.taps += r.taps; out.sends += r.sends; out.told += r.told;
    const level = LEVELS[s % LEVELS.length].name, hard = r.bad.filter((b) => !isKnown(level, b));
    if (r.bad.length) out.failed.push({ seed: s, level, bad: r.bad, hard });
    if (stopAtFirst && hard.length) break;
  }
  await pg.close(); return out;
}
/** The shortest workout that still goes wrong in the same way. */
async function shortest(seed, broken) {
  const code = compile(broken), pg = await database(); let steps = script(seed);
  /* The unknown kind first: a known one beside it is not what is being looked for. */
  const level = LEVELS[seed % LEVELS.length].name, kind = (b) => (b.find((x) => !isKnown(level, x)) ?? b[0])?.split(':')[0];
  const run = async (p, talk) => { await empty(pg); return (await world(code, pg, seed, p, talk)).bad; };
  const first = await run(steps); if (!first.length) { console.log(`Workout ${seed}: nothing wrong.`); await run(steps, true); return; }
  for (let size = steps.length >> 1; size >= 1; size >>= 1) for (let i = 0; i < steps.length;) { const p = [...steps.slice(0, i), ...steps.slice(i + size)], b = await run(p); if (b.some((x) => x.split(':')[0] === kind(first))) steps = p; else i += size; }
  console.log(`Workout ${seed}, cut to ${steps.length} steps:`);
  for (const b of await run(steps, true)) console.log(`  WRONG: ${b}`);
  await pg.close();
}

if (argv.includes('--part')) {
  const o = await some(Number(opt('--from')), Number(opt('--runs')), opt('--break'), argv.includes('--first')); console.log('@@' + JSON.stringify(o)); process.exit(0);
}
pageCheck();
if (opt('--seed')) { await shortest(Number(opt('--seed')), opt('--break')); process.exit(0); }
const part = (from, runs, extra = []) => new Promise((done, no) => {
  const c = spawn(process.execPath, ['--no-warnings', fileURLToPath(import.meta.url), '--part', '--pglite', PG, '--from', String(from), '--runs', String(runs), ...extra], { stdio: ['ignore', 'pipe', 'pipe'] });
  let o = '', e = ''; c.stdout.on('data', (d) => { o += d; }); c.stderr.on('data', (d) => { e += d; });
  c.on('close', () => { const l = o.split('\n').find((x) => x.startsWith('@@')); if (l) done(JSON.parse(l.slice(2))); else no(new Error(`a part died: ${e.slice(-1500)}`)); });
});
const t0 = Date.now();
if (argv.includes('--selftest')) {
  const names = Object.keys(BREAKS); let missed = 0;
  const base = await part(1, 250); if (base.failed.some((f) => f.hard.length)) { console.log('RED. It fails with nothing broken: run it without --selftest first.'); process.exit(1); }
  for (let i = 0; i < names.length; i += 4) for (const [n, r] of await Promise.all(names.slice(i, i + 4).map(async (n) => [n, await part(1, 250, ['--break', n])]))) {
    /* Noticing is a kind the healthy code never shows, or a known one at least five times as often and ten times more. */
    const often = (p, k) => p.failed.filter((f) => f.bad.some((b) => b.startsWith(`${k}:`))).length, more = Object.keys(KNOWN).find((x) => often(r, x) >= Math.max(5 * often(base, x), often(base, x) + 10));
    const h = r.failed.find((f) => f.hard.length) ?? (more && r.failed.map((f) => ({ ...f, hard: f.bad.filter((b) => b.startsWith(`${k}:`)) })).find((f) => f.hard.length)); if (!h) missed++;
    console.log(`${h ? 'noticed' : 'MISSED '}  ${n}${h ? `  (workout ${h.seed}: ${h.hard[0]})` : ''}`);
  }
  console.log(missed ? `RED. ${missed} of ${names.length} faults went unnoticed.` : `GREEN. All ${names.length} faults noticed.`); process.exit(missed ? 1 : 0);
}
const runs = Number(opt('--runs', 1200)), from = Number(opt('--from', 1)), P = 4, each = Math.ceil(runs / P);
const parts = await Promise.all(Array.from({ length: P }, (_, i) => part(from + i * each, each)));
const sum = (k) => parts.reduce((a, p) => a + p[k], 0), failed = parts.flatMap((p) => p.failed);
console.log(`${sum('runs')} workouts, ${sum('taps')} taps, ${sum('sends')} sends, ${sum('told')} times he was told another number stayed. ${Math.round((Date.now() - t0) / 1000)} s.`);
const groups = Map.groupBy(failed.flatMap((f) => f.bad.map((b) => ({ ...f, b }))), (x) => `${x.level} / ${x.b.split(':')[0]}`);
for (const [g, l] of groups) console.log(`  ${isKnown(l[0].level, l[0].b) ? 'known, small' : 'WRONG'}  ${g}: ${new Set(l.map((x) => x.seed)).size} workouts, first ${l[0].seed}: ${l[0].b}`);
const hard = failed.filter((f) => f.hard.length);
console.log(hard.length ? `RED. ${hard.length} workouts went wrong. One of them step by step: --seed ${hard[0].seed}` : 'GREEN. No set lost, none doubled, nothing said saved that was not.');
process.exit(hard.length ? 1 : 0);
