/* Regression suite for src/lib/gym/quick-log.mts, run by verify.mjs.
 *
 *   node --experimental-strip-types src/lib/gym/quick-log.test.ts
 *
 * THE CASES ARE HIS OWN NOTES, verbatim, #63 to #87 (2026-11-22 to 12-03): the text the box exists to
 * read. A case that fails means the page would show him a wrong line, or send a set to the note.
 *
 * SAME INDEX AND SAME TIE RULE AS THE PAGE, since 2026-12-03: `buildQuickIndex` and `quickPreferFor`
 * are what page.tsx and GymClient call. The first version of this file built its own index, and the
 * parser replay found "curl" and "press" passing here while logging a lift on the phone. Each case
 * names the day the page would be on (default Lower 2). */
import fs from 'node:fs';
import { parseQuickLog, describeSets, sameAgainText, buildQuickIndex, quickPreferFor, searchLifts } from './quick-log.mts';

const root = new URL('../../../content/gym/', import.meta.url);
const movements = JSON.parse(fs.readFileSync(new URL('movements.json', root), 'utf8'));
const program = JSON.parse(fs.readFileSync(new URL('program.json', root), 'utf8'));
const equipment = JSON.parse(fs.readFileSync(new URL('equipment.json', root), 'utf8'));
/* The bar the page passes (gear().bar reads the same file). */
const index = buildQuickIndex(movements, program.days, equipment.barbell?.bar);
const preferOn = (day: string) => quickPreferFor(program.days, day);

type Want = { id?: string | null; sets?: [number | null, number | null][]; ok?: boolean };
const S3 = (w: number | null, r: number): [number | null, number][] => [[w, r], [w, r], [w, r]];
/* [text, wanted lines, day]. `ok: false` means the line goes to the note: nothing written as a set. */
const cases: [string, Want[], string?][] = [
  ['Did bb row 60x8x3 with goblet db 30x10x3', [
    { id: 'bb-row', sets: S3(60, 8) },
    { id: 'heavy-goblet-squat', sets: S3(30, 10) },
  ]],
  ['Did overhead bb shoulder 70kgx5x3 super set woth sumo squat db 36kgx 10 x 3', [
    { id: 'bb-overhead-press', sets: S3(70, 5) },
    { id: 'sumo-goblet-squat', sets: S3(36, 10) },
  ]],
  ['Leg press 140x8 160x6 180x5', [{ id: 'leg-press', sets: [[140, 8], [160, 6], [180, 5]] }]],
  ['Seated shoulder press db 26x8x3', [{ id: 'db-seated-ohp', sets: S3(26, 8) }]],
  ['Leg extension 70kgx10x3\nSeated leg curls 50kgx10x3', [
    { id: 'leg-extension', sets: S3(70, 10) },
    { id: 'leg-curl', sets: S3(50, 10) },
  ]],
  ['Barbell curls 38kg x8x3', [{ id: 'bb-curl', sets: S3(38, 8) }]],
  ['Did standing bb shoulder press 50kgx5x3  with goblet squat 28x9x3', [
    { id: 'bb-overhead-press', sets: S3(50, 5) },
    { id: 'heavy-goblet-squat', sets: S3(28, 9) },
  ]],
  ['ez bar overhead 38x6x3 with ez curls 38x8x3', [
    { id: 'ez-overhead-tricep-extension', sets: S3(38, 6) },
    { id: 'bb-curl', sets: S3(38, 8) },
  ]],
  ['32.9 x 9 tricpe push down x3', [{ id: 'tricep-pushdown', sets: S3(32.9, 9) }]],
  ['hanging knee raises 10x3', [{ id: 'hanging-leg-raise', sets: S3(null, 10) }]],
  ['rdl 80x8x3', [{ id: 'romanian-deadlift', sets: S3(80, 8) }]],
  ['rdl 80x8 90x5 90x6', [{ id: 'romanian-deadlift', sets: [[80, 8], [90, 5], [90, 6]] }]],
  ['hip thrust 57x10x3', [{ id: 'machine-hip-thrust', sets: S3(57, 10) }]],
  /* Nothing a lift could be: it must come back unmatched, so the page saves it as a note. */
  ['Pec fly machines are shit on here', [{ id: 'pec-deck-fly', ok: false }]],
  ['gym os packed so im kind of winging it', [{ id: null }]],
  /* The 2026-12-03 adversary's inputs: each was written to the log as the wrong thing. */
  ['hip abduction machine 40x10x3', [{ id: 'machine-hip-abduction', sets: S3(40, 10) }]],
  ['Hip Abduction Machine 40x10x3', [{ id: 'machine-hip-abduction' }]],
  ['curl 16x10x3', [{ id: null }], 'up1'],
  ['squat 80x5x3', [{ id: null }], 'lo1'],
  ['overhead press 40x8x3', [{ id: null }]],
  ['leg press 3x10 60kg', [{ id: 'leg-press', ok: false }], 'lo1'],
  ['leg press 60kg 3x10', [{ id: 'leg-press', ok: false }], 'lo1'],
  /* "PER SIDE" (2026-12-05), his own notes. A loaded barbell: each end plus the 20 kg bar, as #76 and #89
     were logged by hand. A plate-loaded "kg a side" machine: as typed (#75). Anything else: the note. */
  ['bb row 30 lgx7x3 per side', [{ id: 'bb-row', sets: S3(80, 7) }], 'up2'],
  ['standing bb press 15kg per side x 5 x 3', [{ id: 'bb-overhead-press', sets: S3(50, 5) }]],
  ['bb row 30kg per side x7x3', [{ id: 'bb-row', sets: S3(80, 7) }], 'up2'],
  ['incline chest press 25 per side x10x3', [{ id: 'machine-chest-press', sets: S3(25, 10) }], 'up2'],
  /* 2026-12-18: the plate-loaded twins are read only when he says so; the plain lift reads as before. */
  ['lat pulldown 93x6x3', [{ id: 'lat-pulldown', sets: S3(93, 6) }], 'lo1'],
  ['lat pulldown 93x6x3', [{ id: 'lat-pulldown', sets: S3(93, 6) }], 'up1'],
  ['lat pulldown machine 50x10x3', [{ id: 'lat-pulldown', sets: S3(50, 10) }], 'up1'],
  ['chest supported row 28x10x3', [{ id: 'chest-supported-row', sets: S3(28, 10) }], 'up2'],
  ['plate loaded lat pulldown 80x6x3 per side', [{ id: 'plate-lat-pulldown', sets: S3(80, 6) }], 'up1'],
  ['chest supported row machine 40x6x3', [{ id: 'plate-chest-row', sets: S3(40, 6) }], 'up1'],
  /* 2026-12-18, his #118 verbatim (one letter dropped) and #117's lift, which no list had. */
  ['Ches supported row plate loaded 40kg per side x 7x3', [{ id: 'plate-chest-row', sets: S3(40, 7) }], 'up1'],
  ['db fly 10x11x3', [{ id: 'db-fly', sets: S3(10, 11) }], 'up1'],
  ['Did db fly 10x11x3', [{ id: 'db-fly', sets: S3(10, 11) }], 'lo2'],
  /* The lifts added that day must not take a line from the lift he already logs by that name. */
  ['hip thrust 57x10x3', [{ id: 'machine-hip-thrust', sets: S3(57, 10) }], 'lo3'],
  ['seated leg curl 50x10x3', [{ id: 'leg-curl', sets: S3(50, 10) }], 'lo1'],
  ['db curl 16x10x3', [{ id: 'bicep-curl', sets: S3(16, 10) }], 'up1'],
  ['hammer curl 20x10x3', [{ id: 'db-hammer-curl', sets: S3(20, 10) }], 'up2'],
  ['incline chest press 40x8x3', [{ id: 'machine-chest-press', sets: S3(40, 8) }], 'up2'],
  ['reverse fly 10x12x3', [{ id: 'db-reverse-fly', sets: S3(10, 12) }], 'up1'],
  ['db hip thrust 36x11x3', [{ id: 'db-hip-thrust', sets: S3(36, 11) }], 'lo3'],
  ['goblet squat 30x10x3 per side', [{ id: 'heavy-goblet-squat', ok: false }]],
  ['barbell curls 10x8x3 per side', [{ id: 'bb-curl', ok: false }]],
  ['bb row 30x7 35x6 per side', [{ id: 'bb-row', ok: false }], 'up2'],
  ['bb row 60 lgx8x3', [{ id: 'bb-row', sets: S3(60, 8) }], 'up2'],
  /* 2026-12-05 adversary: a per-side piece after a plain one. Was the first a total or a side? Not ours
     to guess: the whole line goes to the note (it logged 30 and sent the rest to the note). */
  ['bb row 30x7x3, 35 per side x5', [{ id: 'bb-row', ok: false }, { id: null, ok: false }], 'up2'],
  ['bb row 30x7x3 then 35 per side x5', [{ id: 'bb-row', ok: false }, { id: null, ok: false }], 'up2'],
  /* A set count after a comma belongs to the lift before it, only when that lift has one set and no count. */
  ['bb row 60x8, 3 sets', [{ id: 'bb-row', sets: S3(60, 8) }]],
  ['bb row 60x8, x3', [{ id: 'bb-row', sets: S3(60, 8) }]],
  ['leg press 140x8 160x6, 3 sets', [{ id: 'leg-press', ok: false }]],
  /* Sets after a comma carry on the lift before them. */
  ['rdl 80x8, 90x5, 90x6', [{ id: 'romanian-deadlift', sets: [[80, 8], [90, 5], [90, 6]] }]],
  ['pulldown 50x12,50x10', [{ id: 'lat-pulldown', sets: [[50, 12], [50, 10]] }], 'up1'],

  /* THE 2026-12-03 PARSER REPLAY: every line here was LOGGED as something he did not do. */
  /* Two lifts in one run, no joining word: split, each its own. */
  ['rdl 80x8x3 leg curl 40x10x3', [{ id: 'romanian-deadlift', sets: S3(80, 8) }, { id: 'leg-curl', sets: S3(40, 10) }]],
  /* His note #64: "3and" had no word boundary. The pushdown is 32.9 x 9, three sets; the knee raise ten. */
  ['32.9 x 9 tricpe push x3and 10 hanging knee', [{ id: 'tricep-pushdown', sets: S3(32.9, 9) }, { id: 'hanging-leg-raise', sets: [[null, 10]] }], 'up1'],
  /* What follows "instead of" is what he did NOT do. */
  ['did bb row 60x8x3 in place of single arm row', [{ id: 'bb-row', sets: S3(60, 8) }], 'up2'],
  ['did goblet squat 30x10x3 instead of lateral lunges', [{ id: 'heavy-goblet-squat', sets: S3(30, 10) }], 'lo3'],
  ['instead of bb row did db row 30x10x3', [{ id: null }], 'up2'],
  ['swapped bb row for db row 30x10x3', [{ ok: false } as Want], 'up2'],
  /* Did not happen. */
  ['hip thrust 57x10x3 skipped', [{ id: 'machine-hip-thrust', ok: false }]],
  ['didnt do hip thrust 57x10x3', [{ id: 'machine-hip-thrust', ok: false }]],
  ['rdl 80x8x3 failed', [{ id: 'romanian-deadlift', ok: false }]],
  /* A lone pair where either number could be a set count (his note #80, "bb rdl 80x3"). */
  ['bb rdl 80x3', [{ id: 'romanian-deadlift', ok: false }]],
  ['rdl 3x8', [{ id: 'romanian-deadlift', ok: false }]],
  ['farmers carry 3x40', [{ id: 'farmer-carry', ok: false }], 'lo1'],
  /* Bodyweight: sets first or reps first, read by size; a third number is a weight, so a note. */
  ['hanging leg raise 3x10', [{ id: 'hanging-leg-raise', sets: S3(null, 10) }]],
  ['Hanging knee raises between overhead db 3x10', [{ ok: false } as Want]],
  ['glute bridge 57x10x3', [{ ok: false } as Want]],
  /* Digits that belong to another number. */
  ['hip thrust 57x10.5x3', [{ id: 'machine-hip-thrust', ok: false }]],
  ['leg press 100x8-10x3', [{ id: 'leg-press', ok: false }], 'lo1'],
  /* Units and sides the log cannot hold as typed. */
  ['rdl 80x8x3 lb', [{ id: 'romanian-deadlift', ok: false }]],
  /* A barbell "per side" is converted since 2026-12-05 (25 a side + 20 bar), shown on the preview;
     a dumbbell's "per side" may be per hand, so it still cannot be held as typed. */
  ['bb row 25x8x3 per side', [{ id: 'bb-row', sets: S3(70, 8) }], 'up2'],
  ['db single arm row 25x8x3 per side', [{ id: 'db-single-arm-row', ok: false }], 'up2'],
  ['Did farmer carry x2 x 120 s', [{ ok: false } as Want], 'lo1'],
  /* Counts and zeros that are typos, not sets. */
  ['rdl 80x8x12', [{ id: 'romanian-deadlift', ok: false }]],
  ['rdl 80x0x3', [{ id: 'romanian-deadlift', ok: false }]],
  ['rdl 80x8 85x6 x3', [{ id: 'romanian-deadlift', ok: false }]],
  /* Numbers after a comma that are not sets: the whole line is a note, nothing silently dropped. */
  ['rdl 80x8, 85, 6', [{ id: 'romanian-deadlift', ok: false }]],
  ['hip thrust 32,5x10x3', [{ ok: false } as Want]],
  /* The 2026-12-03 adversary: a second group in a comment, a plan, a count word, an unknown word. */
  ['rdl 80x8x3 (was 75x8x3)', [{ id: 'romanian-deadlift', ok: false }]],
  ['rdl 85x8x3 planned, did 80x8x3', [{ ok: false } as Want, { ok: false } as Want]],
  ['rdl 80x8 three sets', [{ id: 'romanian-deadlift', ok: false }]],
  ['rdl 80x8x3 tried', [{ id: 'romanian-deadlift', ok: false }]],
  ['rdl 80x8x3?', [{ id: 'romanian-deadlift', ok: false }]],
  ['sl rdl 16x8x3', [{ ok: false } as Want]],
  ['db curl 16x10x3 each arm', [{ ok: false } as Want], 'up2'],
  /* One generic word is not a lift. */
  ['press 40x8x3', [{ id: null }], 'lo1'],
  ['row 40x8x3', [{ id: null }], 'up2'],
  ['incline 28x9x3', [{ id: null }], 'up1'],
  /* ...but a word only ONE lift uses is that lift's name (2026-12-06 replay: "cossack" went to the note). */
  ['cossack 16x7x3', [{ id: 'cossack-squat', sets: S3(16, 7) }], 'lo3'],
  /* "X TAKEN, DID Y" (2026-12-06). His note #89 verbatim: the station he could not get, then what he did.
     The clause before "did" names what he did NOT do, like "instead of"; its "no" is not a negation. */
  ['No vert pull available did bb row 30 lgx7x3 per side woth hanging knee raises super set x3x8', [
    { id: 'bb-row', sets: S3(80, 7) },
    { id: 'hanging-leg-raise', sets: S3(null, 8) },
  ], 'up2'],
  ['hip thrust taken did sumo goblet 36x10x3', [{ id: 'sumo-goblet-squat', sets: S3(36, 10) }], 'lo3'],
  ['hip thrust machine was taken so i did sumo squat 36x10x3', [{ id: 'sumo-goblet-squat', sets: S3(36, 10) }], 'lo3'],
  /* No "did": which lift the numbers belong to is a guess. A "not" after "did" still means it did not happen. */
  ['hip thrust taken sumo goblet 36x10x3', [{ ok: false } as Want], 'lo3'],
  ['rack taken did not do squat 80x5x3', [{ ok: false } as Want], 'lo1'],
  ['hip thrust taken', [{ ok: false } as Want], 'lo3'],
  /* 2026-12-06 adversary: numbers on the lift he could NOT get were logged as done. Any "taken" the
     pattern above does not read sends the line to the note. */
  ['bb row 60x8x3 taken did goblet 30x10x3', [{ ok: false } as Want, { ok: false } as Want], 'lo2'],
  ['hip thrust 60x10x3 taken did goblet 30x10x3', [{ ok: false } as Want, { ok: false } as Want], 'lo2'],
  /* A modifier alone is a style, not a lift: "sumo" may be a sumo deadlift, 100 kg is no goblet. */
  ['sumo 100x5x3', [{ ok: false } as Want], 'lo2'],
  ['front 60x8x3', [{ ok: false } as Want], 'lo1'],
  /* "raise" alone fits nine lifts; it read as the lateral raise because "side raise" lost "side" as filler. */
  ['raise 20x10x3', [{ id: null }], 'lo1'],
  ['side raise 8x12x3', [{ id: 'db-lateral-raise', sets: S3(8, 12) }], 'up1'],

  /* THE 2026-12-20 AUDIT (scratchpad audit-quicklog/REPORT.md): lines the parser attached to the wrong lift
     or the wrong numbers. Letters are the report's findings. */
  /* A: the plate-loaded twin steps aside unless he says plate; "pec deck" is not the rear-delt machine. */
  ['pec fly 40x10x3', [{ id: 'pec-deck-fly', sets: S3(40, 10) }], 'up1'],
  ['pec fly 40x10x3', [{ id: 'pec-deck-fly', sets: S3(40, 10) }], 'lo1'],
  ['plate loaded pec fly 20 per side x10x3', [{ id: 'plate-pec-fly', sets: S3(20, 10) }], 'up1'],
  ['pec deck 40x10x3', [{ ok: false }], 'up1'],
  ['pec deck 40x10x3', [{ ok: false }], 'lo1'],
  /* B: a tie is broken only by a lift on today's card (or its swaps), never by "somewhere in the week". */
  ['chest press 40x8x3', [{ ok: false }], 'lo1'],
  ['tricep extension 20x10x3', [{ ok: false }], 'lo1'],
  ['tricep extension 20x10x3', [{ ok: false }], 'lo3'],
  /* C: an implement or side word the matched lift's name does not contain. */
  ['standing db press 20x8x3', [{ ok: false }], 'lo2'],
  ['standing db press 20x8x3', [{ ok: false }], 'up2'],
  ['single arm pulldown 20x10x3', [{ ok: false }], 'up1'],
  ['single arm lat pulldown 20x10x3', [{ ok: false }], 'up1'],
  ['single arm cable row 20x10x3', [{ ok: false }], 'up2'],
  ['single arm tricep pushdown 15x10x3', [{ ok: false }], 'up1'],
  ['single leg curl 20x10x3', [{ ok: false }], 'lo1'],
  ['single leg extension 20x10x3', [{ ok: false }], 'lo1'],
  ['db front squat 30x10x3', [{ ok: false }], 'lo1'],
  ['db leg press 20x10x3', [{ ok: false }], 'lo1'],
  ['cable hip thrust 40x10x3', [{ ok: false }], 'lo3'],
  /* ...and the words that only narrow still read. */
  ['lat pulldown machine 50x10x3', [{ id: 'lat-pulldown', sets: S3(50, 10) }], 'up1'],
  ['seated leg curl 50x10x3', [{ id: 'leg-curl', sets: S3(50, 10) }], 'lo1'],
  ['standing bb press 50x5x3', [{ id: 'bb-overhead-press', sets: S3(50, 5) }], 'lo2'],
  /* D: "side" after a number, "plates", and "each leg" are not read as the total. */
  ['bb row 30x7x3 side', [{ ok: false }], 'up2'],
  ['bb row 30 side x7x3', [{ ok: false }], 'up2'],
  /* "a side" on a barbell is the existing per-side rule (30 a side + 20 bar), shown on the preview. */
  ['bb row 30x7x3 a side', [{ id: 'bb-row', sets: S3(80, 7) }], 'up2'],
  ['db curl 16x10x3 side', [{ ok: false }], 'up1'],
  ['bb row plates 40x8x3', [{ ok: false }], 'up2'],
  ['bb row plate 40x8x3', [{ ok: false }], 'up2'],
  ['reverse lunges 16x10x3 each leg', [{ ok: false }], 'lo3'],
  ['single leg rdl 16x8 each leg', [{ ok: false }], 'lo3'],
  /* E: weight and reps swapped, a count that is a typo, "2x20" for a pair of 20s. */
  ['bb row 8x80', [{ ok: false }], 'up2'],
  ['bb row 10x60', [{ ok: false }], 'up2'],
  ['bb row 12x100', [{ ok: false }], 'up2'],
  ['leg press 12x140', [{ ok: false }], 'lo1'],
  ['bb row 8x80x3', [{ ok: false }], 'up2'],
  ['bb row 80x3x8', [{ ok: false }], 'up2'],
  ['bb row 100x3x5', [{ ok: false }], 'up2'],
  ['bb row 80x8x7', [{ ok: false }], 'up2'],
  ['bb row 60x10x10', [{ ok: false }], 'up2'],
  ['bb row 2x20 x8x3', [{ ok: false }], 'up2'],
  ['farmer carry 2x20 x3', [{ ok: false }], 'lo1'],
  ['bb row 80x8x6', [{ id: 'bb-row', sets: [[80, 8], [80, 8], [80, 8], [80, 8], [80, 8], [80, 8]] }], 'up2'],
  ['bb row 100x3x3', [{ id: 'bb-row', sets: S3(100, 3) }], 'up2'],
  /* F: a half-cut line must not log its first half. */
  ['bb row 80x8 to 10 x3', [{ id: 'bb-row', ok: false }, { ok: false }], 'up2'],
  ['bb row 60x8 goblet 30x10 3 sets each', [{ id: 'bb-row', ok: false }, { ok: false }], 'up2'],
  /* G (unchanged by decision): a lone WxR is one set; the preview says "1 set". */
  ['Paired it with seated shoulder press 26kg x 8', [{ id: null }, { id: 'db-seated-ohp', sets: [[26, 8]] }], 'lo3'],
  /* H: lifts the catalogue only has in a stricter form. */
  ['glute bridge 20x3', [{ ok: false }], 'lo2'],
  ['single leg glute bridge 20x3', [{ id: 'single-leg-glute-bridge', ok: true }], 'lo2'],
  ['db bench 24x10x3', [{ ok: false }], 'lo3'],
  ['db incline press 24x10x3', [{ id: 'db-incline-press', sets: S3(24, 10) }], 'lo3'],
  /* MISSED: each of these reads one way and went to the note. */
  ['bb row 80x8x3.', [{ id: 'bb-row', sets: S3(80, 8) }], 'up2'],
  ['bb row 80x8.', [{ id: 'bb-row', sets: [[80, 8]] }], 'up2'],
  ['dips 8x3', [{ id: 'dip', sets: S3(null, 8) }], 'lo2'],
  ['dips 3x8', [{ id: 'dip', sets: S3(null, 8) }], 'lo2'],
  ['RDLs 80x8x3', [{ id: 'romanian-deadlift', sets: S3(80, 8) }], 'lo2'],
  ['push up 20x3', [{ id: 'pushup', sets: S3(null, 20) }], 'up1'],
  ['push ups 3x20', [{ id: 'pushup', sets: S3(null, 20) }], 'up1'],
  ['lat pull 93x6x3', [{ id: 'lat-pulldown', sets: S3(93, 6) }], 'up1'],
  ['pull up 8x3', [{ id: 'pullup', sets: S3(null, 8) }], 'up2'],
  ['pullups 8x3', [{ id: 'pullup', sets: S3(null, 8) }], 'up2'],
];

let failed = 0;
for (const [text, want, day = 'lo2'] of cases) {
  const got = parseQuickLog(text, index, preferOn(day));
  const problems: string[] = [];
  if (got.length !== want.length) problems.push(`${got.length} lines, wanted ${want.length}`);
  want.forEach((w, i) => {
    const g = got[i];
    if (!g) return;
    if ('id' in w && (g.match?.id ?? null) !== w.id) problems.push(`line ${i + 1} read as ${g.match?.id ?? 'nothing'}, wanted ${w.id ?? 'nothing'}`);
    const wantOk = w.ok ?? (w.sets ? true : undefined);
    if (wantOk !== undefined && g.ok !== wantOk) problems.push(`line ${i + 1} ok=${g.ok}, wanted ${wantOk}`);
    if (w.sets) {
      const gs = JSON.stringify(g.sets.map((s) => [s.weight, s.reps]));
      if (gs !== JSON.stringify(w.sets)) problems.push(`line ${i + 1} sets ${gs}, wanted ${JSON.stringify(w.sets)}`);
    }
  });
  if (problems.length) {
    failed++;
    console.log(`FAIL  [${day}] ${JSON.stringify(text)}\n      ${problems.join('\n      ')}`);
  } else {
    console.log(`ok    [${day}] ${JSON.stringify(text)} -> ${got.map((g) => (g.ok ? `${g.match?.name} [${describeSets(g.sets, 'kg')}]` : 'NOTE')).join(' | ')}`);
  }
}

/* "SAME AGAIN" MUST READ BACK AS EXACTLY WHAT HE DID. The 2026-12-03 adversary: it built
   "Leg Press 180x5x3" from 140x8 160x6 180x5. Each case: the lifts in, the box text out, and the box
   text parsed again must give the same sets on the same lift. */
const again: [{ id: string; name: string; sets: [number | null, number | null][] }[], string, string][] = [
  [[{ id: 'leg-press', name: 'Leg Press', sets: [[140, 8], [160, 6], [180, 5]] }], 'Leg Press 140x8 160x6 180x5', 'lo1'],
  [[{ id: 'bb-row', name: 'BB Row', sets: S3(60, 8) }], 'BB Row 60x8x3', 'lo2'],
  [[{ id: 'hanging-leg-raise', name: 'Hanging Leg Raise', sets: S3(null, 10) }], 'Hanging Leg Raise 10x3', 'lo2'],
  /* Uneven bodyweight sets have no form the box reads back exactly: left out, never approximated. */
  [[{ id: 'hanging-leg-raise', name: 'Hanging Leg Raise', sets: [[null, 10], [null, 8]] }], '', 'lo2'],
  /* A loadable lift with a set missing its weight cannot be written without a guess: left out. */
  [[{ id: 'bb-row', name: 'BB Row', sets: [[60, 8], [null, 8]] }], '', 'lo2'],
  /* A stored name with punctuation the splitter would cut on. */
  [[{ id: 'bb-row', name: 'BB Row (overhand, wide)', sets: [[60, 8], [60, 8]] }], 'BB Row 60x8x2', 'lo2'],
  /* A single set that is ambiguous alone ("rdl 80x3") is written with its count, which is not. */
  [[{ id: 'romanian-deadlift', name: 'BB Romanian Deadlift', sets: [[80, 3]] }], 'BB Romanian Deadlift 80x3x1', 'lo2'],
];
for (const [lifts, want, day] of again) {
  const text = sameAgainText(lifts.map((l) => ({ ...l, sets: l.sets.map(([weight, reps]) => ({ weight, reps })) })), index, preferOn(day));
  const back = text ? parseQuickLog(text, index, preferOn(day)) : [];
  const roundTrip = back.every((b, i) => b.ok && b.match?.id === lifts[i]?.id);
  if (text !== want || !roundTrip) {
    failed++;
    console.log(`FAIL  same again ${JSON.stringify(lifts.map((l) => l.name))} -> ${JSON.stringify(text)}, wanted ${JSON.stringify(want)}`);
  } else console.log(`ok    same again -> ${JSON.stringify(text)}`);
}

/* THE CARD'S "OTHER LIFT" SEARCH. What he typed into notes on 12-07 (#90 to #97) because no chip had
   it, and the lift each one has to put in the list. [typed so far, an id that must be listed, day]. */
const search: [string, string, string][] = [
  ['sumo db sqiat', 'sumo-goblet-squat', 'lo3'],
  ['sumo', 'sumo-goblet-squat', 'lo3'],
  ['lat pull', 'lat-pulldown', 'lo3'],
  ['lat pulldown', 'lat-pulldown', 'lo3'],
  ['bb standing overhead press', 'bb-overhead-press', 'lo3'],
  ['standing press', 'bb-overhead-press', 'lo3'],
  ['seated over head', 'db-seated-ohp', 'lo3'],
  ['db curl', 'bicep-curl', 'lo3'],
  ['incline chest press', 'machine-chest-press', 'lo3'],
  ['db hip thrust', 'machine-hip-thrust', 'lo3'],
  ['hip thr', 'smith-hip-thrust', 'lo3'],
  /* 12-11, his #102 and #104: the two plate-loaded machines he could not find on Upper 1. */
  ['plate loaded lat pulldown', 'plate-lat-pulldown', 'up1'],
  ['lat pull', 'plate-lat-pulldown', 'up1'],
  ['chest supported row', 'plate-chest-row', 'up1'],
  ['chest supported row machine', 'plate-chest-row', 'up2'],
  /* 12-12, his #108/#109: what he typed into the extra box and the RDL's rest. */
  ['db curl', 'bicep-curl', 'lo2'],
  ['abduct', 'machine-hip-abduction', 'up1'],
  ['ez curl', 'bb-curl', 'up1'],
  /* 12-18, his #116: "Why isn't db fly an option? ... are we missing more options?" */
  ['db fly', 'db-fly', 'up1'],
  ['fly', 'db-fly', 'up1'],
  ['kickback', 'glute-kickback-machine', 'lo2'],
  ['lying leg', 'lying-leg-curl', 'lo1'],
  ['abs', 'machine-ab-crunch', 'lo2'],
  ['hip thrust', 'pin-hip-thrust', 'lo2'],
  /* 2026-12-20 UI audit: `canon` makes "romanian deadlift" "rdl", so the display name's own words found
     nothing. A typed prefix of any word on the card's name lists the lift (search only). */
  ['romanian', 'romanian-deadlift', 'lo2'],
  ['roman', 'romanian-deadlift', 'lo2'],
  ['rom', 'db-rdl', 'lo2'],
  ['deadlift', 'romanian-deadlift', 'lo2'],
  ['deadlift', 'db-rdl', 'lo2'],
  ['dead', 'romanian-deadlift', 'lo2'],
  ['romanian deadlift', 'romanian-deadlift', 'lo2'],
];
/* A lift that fits every typed word is listed before one that fits a single word: "leg press" put BB
   Overhead Press and Band Pallof Press (they fit "press") below the real hits, among them. */
for (const [text, day, firstIds] of [['leg press', 'lo2', ['leg-press', 'single-leg-leg-press']]] as const) {
  const names = searchLifts(text, index, preferOn(day), 20).map((e) => e.id);
  const full = names.slice(0, firstIds.length);
  const bad = full.some((id) => !(firstIds as readonly string[]).includes(id));
  const press = (e: string) => (names.indexOf(e) === -1 ? 99 : names.indexOf(e));
  if (bad || press('leg-press') > press('bb-overhead-press')) {
    failed++;
    console.log(`FAIL  search rank [${day}] ${JSON.stringify(text)} -> ${JSON.stringify(names.slice(0, 5))}`);
  } else console.log(`ok    search rank [${day}] ${JSON.stringify(text)} -> ${names.slice(0, 3).join(', ')}`);
}
for (const [text, want, day] of search) {
  const got = searchLifts(text, index, preferOn(day)).map((e) => e.id);
  if (!got.includes(want)) {
    failed++;
    console.log(`FAIL  search [${day}] ${JSON.stringify(text)} -> ${JSON.stringify(got)}, wanted ${want} listed`);
  } else console.log(`ok    search [${day}] ${JSON.stringify(text)} -> ${got.slice(0, 4).join(', ')}${got.length > 4 ? ', ...' : ''}`);
}
/* Words that only narrow never list the whole catalogue alone, and a blank box lists nothing. */
for (const text of ['', 'did', '93kgx6x3']) {
  const got = searchLifts(text, index, preferOn('lo3'));
  if (got.length) { failed++; console.log(`FAIL  search ${JSON.stringify(text)} listed ${got.length}`); }
  else console.log(`ok    search ${JSON.stringify(text)} -> nothing`);
}

console.log(`${cases.length + again.length + search.length + 4} cases, ${failed} failed`);
process.exit(failed ? 1 : 0);
