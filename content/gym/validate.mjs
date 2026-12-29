#!/usr/bin/env node
/**
 * THE GYM'S CONTENT, CHECKED. In `pnpm gates`, so it runs on every build. Rewritten small on 2026-12-24.
 *
 *   node content/gym/validate.mjs                 the check
 *   node content/gym/validate.mjs --print-hash    the hash of the list as it is now, for frozen.changes
 *
 * It holds three kinds of rule and no others: what he said (the list stays until its date, the things he asked for are
 * in it, every stop is a pair in one place), what the building allows (the weight exists, no dumbbells at the pin
 * machines), and what the code needs. It never grades the program against a study: a gate like that is how the list
 * changed 48 times in four and a half months. validate.test.mjs breaks each rule once and watches it refuse. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { apart, heldBy, kindOf, platesText } from '../../src/lib/gym/weights.mts';
import { ROTATION, weeks } from '../../src/lib/gym/rotation.mts';

/** What is locked: which lifts, how many sets, what range, which backup. Weights and words are free. */
export const daysHash = (days) => createHash('sha256')
  .update(JSON.stringify(Object.entries(days).map(([k, d]) => [k, d.blocks.map((b) => b.exercises.map((e) => [e.id, e.sets, e.reps, e.backup.id]))])))
  .digest('hex').slice(0, 16);

/* The catalogue gives a lift one home; these have a second one he uses. */
const ALSO_IN = { 'hanging-leg-raise': ['rack'] };
/* A PAIR HOLDS ONE MACHINE. Until 2026-12-26 two machines of one row passed as "one place", and the leg curl was paired with the hip
 * abduction: "makes no sense to superset on those separate machines ... im not doing that". Walking between two machines
 * that somebody else can sit down at is not a superset. */
const text = (v, min = 1) => typeof v === 'string' && v.trim().length >= min;

/** Every problem, as one line each. Empty when all is well. */
export function check({ program, catalogue, equipment, today }) {
  const bad = [];
  const say = (where, what) => bad.push(`${where}: ${what}`);

  /* ---- the catalogue and the building ---- */
  const stations = Object.assign({}, ...Object.values(equipment.zones).map((z) => z.stations ?? {}));
  const muscles = new Set(Array.isArray(catalogue.muscles) ? catalogue.muscles : Object.keys(catalogue.muscles));
  const variants = new Map();
  for (const [g, m] of Object.entries(catalogue.movements)) {
    for (const x of [...m.primary, ...m.secondary]) if (!muscles.has(x)) say(`movements ${g}`, `unknown muscle ${x}`);
    if (!m.primary.length) say(`movements ${g}`, 'no primary muscle');
    for (const v of m.variants) {
      if (variants.has(v.id)) say(`movements ${v.id}`, 'the same id twice');
      if (!text(v.name)) say(`movements ${v.id}`, 'no name');
      if (!equipment.zones[v.zone]) say(`movements ${v.id}`, `zone ${v.zone} is not in the gym`);
      if (v.station && !stations[v.station]) say(`movements ${v.id}`, `station ${v.station} is not in the gym`);
      variants.set(v.id, { ...v, primary: v.primary ?? m.primary });
    }
  }
  const gear = { bar: equipment.barbell.bar, plates: equipment.barbell.plates, dumbbells: equipment.portable.dumbbells.ladder };

  /* ---- the program ---- */
  const days = Object.entries(program.days);
  if (JSON.stringify(days.map(([k]) => k)) !== JSON.stringify([...ROTATION])) say('days', `must be ${ROTATION.join(', ')}, in that order`);
  if (new Date(`${program.start}T12:00:00Z`).getUTCDay() !== 1) say('start', 'is not a Monday');
  if (new Date(`${program.end}T12:00:00Z`).getUTCDay() !== 5) say('end', 'is not a Friday');
  if (weeks(program.start, program.end) !== 12) say('end', 'is not 12 weeks after the start');
  if (!(program.countFrom <= program.start)) say('countFrom', 'is after the start');

  /** One weight he is asked to pick up on the first day. */
  const loadable = (where, id, w, load) => {
    const v = variants.get(id);
    if (!v || w == null) return;
    const kind = load === 'body' ? 'body' : kindOf(v, stations);
    if (kind === 'body') return say(where, `has a weight (${w}) and is done without one`);
    if (kind === 'db' && !gear.dumbbells.includes(w)) say(where, `there is no ${w} kg dumbbell`);
    if (['bar', 'side', 'total'].includes(kind) && platesText(w, kind, gear) == null) say(where, `${w} kg cannot be made with these plates`);
  };

  const everything = new Set();
  for (const [key, d] of days) {
    if (!text(d.title)) say(key, 'no title');
    if (d.blocks.length < 4 || d.blocks.length > 5) say(key, `${d.blocks.length} stops, not 4 or 5`);
    const today_ = new Set(d.blocks.flatMap((b) => b.exercises.map((e) => e.id)));
    if (today_.size !== d.blocks.reduce((a, b) => a + b.exercises.length, 0)) say(key, 'the same lift twice in one workout');
    for (const [i, b] of d.blocks.entries()) {
      const at = `${key} stop ${i + 1}`;
      if (!text(b.place)) say(at, 'no place');
      if (![90, 120].includes(b.rest)) say(at, `rest ${b.rest}: the page can say 90 or 120 seconds`);
      const solo = b.exercises.length === 1 && text(b.alone, 20);
      if (b.exercises.length !== 2 && !solo) { say(at, 'is not a pair, and does not say why (`alone`). He likes supersets (2026-12-24)'); continue; }
      for (const e of b.exercises) {
        const w = `${at} ${e.id}`;
        everything.add(e.id);
        for (const [who, x, reps] of [['', e, e.reps], [` backup ${e.backup?.id}`, e.backup, e.backup?.reps ?? e.reps]]) {
          if (!x) { say(w, 'no backup'); continue; }
          if (!variants.has(x.id)) say(w + who, 'is not in movements.json');
          /* A push-up or a plank takes floor that other people walk on: "you take so much space ... the same principle as me using two
           * machines at the same time" (2026-12-29). A carry walks the path everybody walks, and he keeps it. */
          else if (variants.get(x.id).implement === 'bodyweight' && !variants.get(x.id).station) say(w + who, 'is done on the open floor, and there is no room for that in this gym');
          if (!text(x.name) || !text(x.how, 20)) say(w + who, 'needs a name and how to do it');
          if (!(Array.isArray(reps) && reps[0] < reps[1])) say(w + who, 'reps must be [low, high]');
          else if (!(x.start?.r >= Math.min(reps[0], 8) && x.start.r <= reps[1])) say(w + who, `starts at ${x.start?.r}, outside ${reps.join(' to ')}`);
          loadable(w + who, x.id, x.start?.w, x.load);
        }
        if (e.sets !== 3) say(w, `${e.sets} sets: the page says three rounds`);
        if (!text(e.why, 20)) say(w, 'no reason for being here');
        if (!['research', 'your log', 'common practice'].includes(e.basis)) say(w, `basis "${e.basis}"`);
        if (!text(e.start?.from, 8)) say(w, 'does not say where its start weight comes from');
        if (e.backup && today_.has(e.backup.id)) say(w, `its backup ${e.backup.id} is already in this workout`);
      }
      /* A pair, and the same pair after either one is swapped for its backup. */
      if (solo) continue;
      const [a, c] = b.exercises;
      for (const [x, y] of [[a.id, c.id], [a.backup?.id, c.id], [a.id, c.backup?.id]]) {
        const shared = (variants.get(x)?.primary ?? []).filter((m) => variants.get(y)?.primary.includes(m));
        if (shared.length) say(at, `${x} and ${y} both work ${shared.join(', ')}`);
      }
      const [va, vc] = [variants.get(a.id), variants.get(c.id)];
      if (!va || !vc) continue;
      const zones = (v) => [v.zone, ...(ALSO_IN[v.id] ?? [])];
      if (va.station && vc.station && !zones(va).some((z) => zones(vc).includes(z))) say(at, `${a.id} is at ${va.zone} and ${c.id} at ${vc.zone}: two places`);
      if (apart(heldBy(va), heldBy(vc))) say(at, `${a.id} and ${c.id} are two machines (${heldBy(va)}, ${heldBy(vc)}): he would have to walk between them`);
      for (const [x, y] of [[va, vc], [vc, va]]) {
        if (x.station && stations[x.station]?.carriedPartnersAllowed === false && ['dumbbell', 'kettlebell', 'barbell'].includes(y.implement) && !y.station) {
          say(at, `${y.id} has to be carried to ${stations[x.station].name}, and that is not allowed there`);
        }
      }
    }
  }
  for (const id of program.tests) if (!everything.has(id)) say('tests', `${id} is not in the program`);
  for (const [i, r] of program.rules.entries()) if (!text(r.title) || !text(r.text, 20)) say(`rules ${i + 1}`, 'needs a title and a text');
  for (const s of program.sources) if (!text(s.claim, 20) || !text(s.limit, 4) || !text(s.name) || !/^https:\/\//.test(s.url)) say(`source ${s.name}`, 'needs a claim, its limit, a name and a link');

  /* ---- what he asked for ---- */
  if (!program.goal?.keep?.length) say('goal.keep', 'is empty: his asks live there');
  for (const k of program.goal?.keep ?? []) {
    if (!text(k.said, 10) || !text(k.on)) say(`goal.keep ${k.what}`, 'needs his words and the date');
    if (!k.anyOf.some((id) => everything.has(id))) say(`goal.keep ${k.what}`, `is gone from the program. He said: "${k.said}"`);
  }

  /* ---- the lock ---- */
  const hash = daysHash(program.days), f = program.frozen, last = f?.changes?.at(-1);
  if (!f || !last) say('frozen', 'is missing');
  else {
    if (f.daysHash !== hash) say('frozen', `the list of lifts changed (${hash}, locked as ${f.daysHash}). It stays until ${f.until}. A change needs an entry in frozen.changes with his words, and the new hash`);
    if (last.hash !== f.daysHash) say('frozen', 'the newest change does not carry the locked hash');
    for (const c of f.changes) if (!text(c.hisWords, 20) || !/^\d{4}-\d\d-\d\d$/.test(c.on)) say('frozen', `the change of ${c.on} has no words of his`);
    if (f.until < program.end) say('frozen', 'ends before the program does');
    if (today > f.until && today > program.end) console.log(`note: the 12 weeks ended on ${program.end}. Read the test on /gym/program with him and decide the next ones.`);
  }
  return bad;
}

export const readAll = (dir = new URL('./', import.meta.url)) => {
  const read = (f) => JSON.parse(readFileSync(new URL(f, dir), 'utf8'));
  return { program: read('program.json'), catalogue: read('movements.json'), equipment: read('equipment.json'), today: new Date(Date.now() - 6 * 3600e3).toISOString().slice(0, 10) };
};

if (process.argv[1] && import.meta.url === pathToFileURL(fileURLToPath(pathToFileURL(process.argv[1]))).href) {
  const all = readAll();
  if (process.argv.includes('--print-hash')) { console.log(daysHash(all.program.days)); process.exit(0); }
  const bad = check(all);
  for (const b of bad) console.error(`FAIL  ${b}`);
  const lifts = Object.values(all.program.days).flatMap((d) => d.blocks.flatMap((b) => b.exercises));
  console.log(bad.length ? `gym content: ${bad.length} problem(s).` : `gym content: ${lifts.length} lifts in 3 workouts, locked until ${all.program.frozen.until}, all of his asks in it.`);
  process.exit(bad.length ? 1 : 0);
}
