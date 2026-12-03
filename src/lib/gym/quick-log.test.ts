/* Regression suite for src/lib/gym/quick-log.mts, run by verify.mjs.
 *
 *   node --experimental-strip-types src/lib/gym/quick-log.test.ts
 *
 * THE CASES ARE HIS OWN NOTES, verbatim, #63 to #87 (2026-11-22 to 12-03): the text the box exists to
 * read. A case that fails means the page would show him a wrong line, or send a set to the note. */
import fs from 'node:fs';
import { parseQuickLog, describeSets, type QuickEntry } from './quick-log.mts';

const root = new URL('../../../content/gym/', import.meta.url);
const movements = JSON.parse(fs.readFileSync(new URL('movements.json', root), 'utf8'));
const program = JSON.parse(fs.readFileSync(new URL('program.json', root), 'utf8'));

const index: QuickEntry[] = [];
for (const mv of Object.values(movements.movements) as { variants?: { id: string; name: string; loadable?: boolean }[] }[]) {
  for (const v of mv.variants ?? []) index.push({ id: v.id, name: v.name, loadable: v.loadable !== false });
}
const inWeek = new Set<string>();
for (const d of Object.values(program.days) as { blocks: { exercises: { id: string }[] }[] }[]) {
  for (const b of d.blocks) for (const e of b.exercises) inWeek.add(e.id);
}
const prefer = (id: string) => (inWeek.has(id) ? 1 : 0);

type Want = { id: string | null; sets?: [number | null, number | null][]; ok?: boolean };
const cases: [string, Want[]][] = [
  ['Did bb row 60x8x3 with goblet db 30x10x3', [
    { id: 'bb-row', sets: [[60, 8], [60, 8], [60, 8]] },
    { id: 'heavy-goblet-squat', sets: [[30, 10], [30, 10], [30, 10]] },
  ]],
  ['Did overhead bb shoulder 70kgx5x3 super set woth sumo squat db 36kgx 10 x 3', [
    { id: 'bb-overhead-press', sets: [[70, 5], [70, 5], [70, 5]] },
    { id: 'sumo-goblet-squat', sets: [[36, 10], [36, 10], [36, 10]] },
  ]],
  ['Leg press 140x8 160x6 180x5', [{ id: 'leg-press', sets: [[140, 8], [160, 6], [180, 5]] }]],
  ['Seated shoulder press db 26x8x3', [{ id: 'db-seated-ohp', sets: [[26, 8], [26, 8], [26, 8]] }]],
  ['Leg extension 70kgx10x3\nSeated leg curls 50kgx10x3', [
    { id: 'leg-extension', sets: [[70, 10], [70, 10], [70, 10]] },
    { id: 'leg-curl', sets: [[50, 10], [50, 10], [50, 10]] },
  ]],
  ['Barbell curls 38kg x8x3', [{ id: 'bb-curl', sets: [[38, 8], [38, 8], [38, 8]] }]],
  ['Did standing bb shoulder press 50kgx5x3  with goblet squat 28x9x3', [
    { id: 'bb-overhead-press', sets: [[50, 5], [50, 5], [50, 5]] },
    { id: 'heavy-goblet-squat', sets: [[28, 9], [28, 9], [28, 9]] },
  ]],
  ['ez bar overhead 38x6x3 with ez curls 38x8x3', [
    { id: 'ez-overhead-tricep-extension', sets: [[38, 6], [38, 6], [38, 6]] },
    { id: 'bb-curl', sets: [[38, 8], [38, 8], [38, 8]] },
  ]],
  ['32.9 x 9 tricpe push down x3', [{ id: 'tricep-pushdown', sets: [[32.9, 9], [32.9, 9], [32.9, 9]] }]],
  ['hanging knee raises 10x3', [{ id: 'hanging-leg-raise', sets: [[null, 10], [null, 10], [null, 10]] }]],
  ['rdl 80x8x3', [{ id: 'romanian-deadlift', sets: [[80, 8], [80, 8], [80, 8]] }]],
  ['hip thrust 57x10x3', [{ id: 'machine-hip-thrust', sets: [[57, 10], [57, 10], [57, 10]] }]],
  /* Nothing a lift could be: it must come back unmatched, so the page saves it as a note. */
  ['Pec fly machines are shit on here', [{ id: 'pec-deck-fly', ok: false }]],
  ['gym os packed so im kind of winging it', [{ id: null }]],
  /* The 2026-12-03 adversary's inputs: each was written to the log as the wrong thing. */
  ['hip abduction machine 40x10x3', [{ id: 'machine-hip-abduction', sets: [[40, 10], [40, 10], [40, 10]] }]],
  ['Hip Abduction Machine 40x10x3', [{ id: 'machine-hip-abduction' }]],
  ['curl 16x10x3', [{ id: null }]],
  ['squat 80x5x3', [{ id: null }]],
  ['overhead press 40x8x3', [{ id: null }]],
  ['leg press 3x10 60kg', [{ id: 'leg-press', ok: false }]],
  ['leg press 60kg 3x10', [{ id: 'leg-press', ok: false }]],
];

let failed = 0;
for (const [text, want] of cases) {
  const got = parseQuickLog(text, index, prefer);
  const problems: string[] = [];
  if (got.length !== want.length) problems.push(`${got.length} lines, wanted ${want.length}`);
  want.forEach((w, i) => {
    const g = got[i];
    if (!g) return;
    if ((g.match?.id ?? null) !== w.id) problems.push(`line ${i + 1} read as ${g.match?.id ?? 'nothing'}, wanted ${w.id ?? 'nothing'}`);
    if (w.ok !== undefined && g.ok !== w.ok) problems.push(`line ${i + 1} ok=${g.ok}, wanted ${w.ok}`);
    if (w.sets) {
      const gs = JSON.stringify(g.sets.map((s) => [s.weight, s.reps]));
      if (gs !== JSON.stringify(w.sets)) problems.push(`line ${i + 1} sets ${gs}, wanted ${JSON.stringify(w.sets)}`);
    }
  });
  if (problems.length) {
    failed++;
    console.log(`FAIL  ${JSON.stringify(text)}\n      ${problems.join('\n      ')}`);
  } else {
    console.log(`ok    ${JSON.stringify(text)} -> ${got.map((g) => `${g.match?.name ?? 'NOTE'} [${describeSets(g.sets, 'kg')}]`).join(' | ')}`);
  }
}
console.log(`${cases.length} cases, ${failed} failed`);
process.exit(failed ? 1 : 0);
