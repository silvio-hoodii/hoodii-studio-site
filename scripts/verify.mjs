#!/usr/bin/env node
/* Run every gate, capture every exit code, and print ONE unambiguous line.
 *
 * WHY THIS EXISTS. An audit of every archived handoff on 2026-08-17 found seven classes of failure
 * that were declared fixed and then happened again. This file kills the one with the dumbest cause
 * and the worst blast radius:
 *
 *   2026-08-11  a piped command swallowed a nonzero exit code and a real lint error reached production
 *   2026-08-13  the ADVERSARIAL VERIFIER built to catch that made the same `$?`-through-a-pipe mistake
 *   2026-08-16  "I pushed it because I read `pnpm build | tail -6` as green", shipping a failed build
 *   2026-08-17  a refusal test printed `exit=0` because `$?` belonged to `tail`, not to the script
 *
 * Four instances, and the fix each time was the sentence "capture the exit code first, then print",
 * which is a rule asking whoever is at the keyboard to remember. `.agents/ENGINEERING.md` says a rule
 * that does not execute is decoration, and this one was decoration four times.
 *
 * THE MECHANISM IS THAT THERE IS NOTHING LEFT TO PIPE. The output is short enough to read whole, so
 * nobody reaches for `| tail`. The last line is either GREEN or RED and says which gate failed. The
 * process exit code agrees with that line, so both readings give the same answer.
 *
 * Deliberately NOT wired into `pnpm build`. This RUNS the build. Its job is to be the thing a person
 * or an agent types before pushing, in place of four commands whose exit codes have to be watched.
 *
 *   node scripts/verify.mjs           # every gate, then the gym probe on a fresh local server
 *   node scripts/verify.mjs --no-probe           # the same without the probe (say so when you use it)
 *   node scripts/verify.mjs --no-build           # everything except `pnpm build` and the probe. CI only
 *
 * `--no-build` EXISTS FOR ONE CALLER AND IS THE WRONG THING TO TYPE BY HAND. Added 2026-09-04 with
 * `.github/workflows/verify.yml`.
 *
 * `pnpm build` cannot run without a database. It is not that the build merely prefers one: three
 * pages are prerendered at build time and query Neon while doing it, so with no connection string
 * the build dies collecting page data for /gym/api/finish, and with a syntactically valid dummy one
 * it dies exporting /reading/about. Measured both ways before this flag was written.
 *
 * That leaves a choice for CI, and the flag is the answer to it. Handing a GitHub Action his real
 * production connection string, so it can prerender two pages, puts a live credential in a second
 * system to buy coverage of a build that VERCEL ALREADY RUNS ON EVERY PUSH. What CI adds that
 * nothing else does is ESLint and the seven suites, none of which touch the database.
 *
 * So CI runs everything else, and the skip is loud rather than silent: the closing line names it,
 * and a green run with the build skipped does not read as a green build. */
import { spawnSync } from 'node:child_process';

const argv = process.argv.slice(2);
const probeAt = argv.includes('--probe') ? (argv[argv.indexOf('--probe') + 1] || 'http://localhost:3007') : null;
const noBuild = argv.includes('--no-build');

/* `pnpm install --frozen-lockfile` is first and is not optional. On 2026-08-09 a dependency was
 * removed by editing package.json directly, every local command passed because node_modules was
 * already correct, and Vercel refused the mismatch and died in 5 seconds without reaching the build. */
const GATES = [
  ['install', 'pnpm', ['install', '--frozen-lockfile']],
  ['typecheck', 'pnpm', ['typecheck']],
  ['lint', 'pnpm', ['lint']],
  ['build', 'pnpm', ['build']],
  /* THE GYM VALIDATOR'S OWN REGRESSION SUITE. Added 2026-08-27 with the `whyHere` gate.
   *
   * A gate that has only ever been seen to PASS has not been seen to work: it may be matching
   * nothing at all. This suite mutates a copy of content/gym in a temp directory and asserts the
   * real validator refuses each mutation, so the checks are watched failing on purpose. It earned
   * its place on its first run by catching a hole in the gate it was written to cover: the
   * verbatim-span check normalised the first character's case in one direction only.
   *
   * Here rather than in `pnpm build`, on purpose. It spawns ten node processes and copies a
   * directory ten times, which belongs in the thing a person types before pushing, not in the
   * deploy path. The pre-push hook runs this file, so it executes on every push either way. */
  ['gym-validator-tests', process.execPath, ['content/gym/validate.test.mjs']],
  /* THE KITCHEN VALIDATOR'S REGRESSION SUITE. Added 2026-08-28, for the same reason and by the same
   * argument as the gym one above, and it earned its place the same way: the bare-colour-endpoint
   * gate it was written around got four out of four wrong on its first live run, and that was caught
   * by a person reading the output. A suite is what makes that not luck. Ten cases, five of which
   * assert the gate lets CORRECT data through, because a checker whose first real finding is false
   * is a checker nobody runs.
   *
   * Here rather than in `pnpm build`, for the gym suite's reason: it copies a directory and spawns a
   * process per case. */
  /* THE PROGRESSION ENGINE'S OWN SUITE. Added 2026-08-28.
   *
   * `suggest` decides what goes on the bar and had no tests at all, which is how three defects
   * reached his cards at once: a bodyweight branch that asked for FEWER reps than he had just done
   * and wrote the number into his log, a stall detector that read two single-set days as a stall and
   * put "deload to 105" on the front squat, and a weighted branch that ADDED counterweight to the
   * assisted pull-up directly above a cue saying that number should go down.
   *
   * Every case uses his real logged numbers, and each fix is paired with the case that catches it
   * overshooting: the deload must still fire on three genuine sessions, and an ordinary lift must
   * still go up.
   *
   * `--experimental-strip-types` because it imports the .ts directly. No build step, no tsx
   * dependency, same reasoning as `coverage.mts` being .mts. */
  ['progression-tests', process.execPath, ['--experimental-strip-types', 'src/lib/gym/progression.test.ts']],
  /* The ids progression skips (content/gym/excluded-sets.json), on his real RDL rows, and that db.ts still reads them. */
  ['excluded-sets-tests', process.execPath, ['--experimental-strip-types', 'src/lib/gym/excluded-sets.test.ts']],
  /* WHEN A SESSION ENDED. Added 2026-10-18: a session only ended on a button press and twice sat open
   * for weeks. An open session past the live window reads as ended at its last set, never at now().
   * The JS half here; `--sql` on the same file checks the Postgres fragments, which needs a database. */
  ['session-end-tests', process.execPath, ['--experimental-strip-types', 'src/lib/gym/session-end.test.ts']],
  ['stations-tests', process.execPath, ['--experimental-strip-types', 'src/lib/gym/stations.test.ts']],
  /* The pre-push check that the live database has the columns this code needs: that it still reads schema.sql. */
  ['guard-schema-selftest', process.execPath, ['scripts/guard-schema.mjs', '--selftest']],
  /* THE QUICK LOG, 2026-12-03: his own notes #63 to #87 read into sets. A failure means the page
   * would show him a wrong line or send a set he did to the note box. */
  ['quick-log-tests', process.execPath, ['--experimental-strip-types', 'src/lib/gym/quick-log.test.ts']],
  /* DAYS DONE THIS ROUND, 2026-12-10: a day he trained must not open looking owed. */
  ['home-tests', process.execPath, ['--experimental-strip-types', 'src/lib/gym/home.test.ts']],
  ['round-tests', process.execPath, ['--experimental-strip-types', 'src/lib/gym/round.test.ts']],
  /* THE DATE HELPERS BEHIND THE /health HEADLINE. Added 2026-08-28.
   *
   * `spanInMonths` does calendar arithmetic, and its month-end clamp CANNOT FIRE on today's data:
   * without a test it is a line nobody has ever seen work, which is the same shape as the {PEAK_*}
   * gate that sat dead after process.exit() and reported zero failures while checking nothing.
   *
   * The three clamp cases were chosen by running the function with the clamp removed, not by
   * reasoning about it, and the first three written turned out to pass on the broken version. One of
   * the three that survived prints a NEGATIVE remainder unclamped. Watched refusing before trusted. */
  ['format-tests', process.execPath, ['--experimental-strip-types', 'src/lib/format.test.ts']],
  /* His clock. Two of these cases are sessions he can personally date, which is the point: a
     timezone test written from the same arithmetic as the code passes while the code is
     self-consistently wrong, and that is what shipped on 2026-09-08. */
  ['day-clock-tests', process.execPath, ['--experimental-strip-types', 'src/lib/day.test.ts']],
  /* THE LOGIN RETURN PATH. Added 2026-09-04 with the consolidation of four login pages into one.
   *
   * This one is here because the change it covers LOOSENED a redirect guard. The bug (A3) was that
   * each login page checked its own app's prefix, so a correct password from /reading/shelf landed
   * in the kitchen. The fix accepts any same-origin path, and "accept more paths" on the form
   * guarding the site's only credential is precisely the change that introduces an open redirect if
   * it is done carelessly. The must-reject half of that suite is the half that earns its place:
   * `//host`, `/` plus backslash, and the whitespace-smuggled variants that get past a naive check
   * and are then normalised by something downstream. */
  ['return-to-tests', process.execPath, ['--experimental-strip-types', 'src/lib/return-to.test.ts']],
  /* THE TWO GYM GATES THAT NOBODY WAS TYPING. Added 2026-08-27.
   *
   * Both existed and both were documented in AGENTS.md as things to run before touching /gym, which
   * is the same enforcement the em dash rule had for four months while being violated constantly.
   * Neither is in `pnpm build`: they read content/gym and nothing else, they take under a second,
   * and they answer questions about the PROGRAMME rather than about the code, so failing a deploy
   * on them would block an unrelated push. Failing a push is exactly right.
   *
   * gym-coverage could not be here until today, because it exited 1 on every run by design. It
   * compares against content/gym/coverage-baseline.json now, so its exit code carries information.
   *
   * Still NOT here: scripts/check-ladder.mjs. It reads his real working weights out of Neon, so it
   * cannot run offline and it can go red with no file edited. The 07:15 sync task runs that one. */
  /* THE COVERAGE INSTRUMENT'S OWN SUITE. Added 2026-08-31, the day two bugs were found in it.
   *
   * `gym-coverage` below is a gate on the PROGRAMME (has a muscle dropped under its dose, has an
   * unsourced lift appeared). It cannot see a defect in the arithmetic doing the grading, and both
   * of the defects were exactly that:
   *
   *   the UNITS ERROR   `perLift.tier` graded a sum of Pelland's `direct` sets against Table 4,
   *                     which is denominated in `fractional`. Both numbers are plausible set counts,
   *                     so the baseline diff, the typecheck and the build all saw nothing.
   *   the TIER GAP      tiers carried a hand-typed `min` AND `max` from the paper's integer bands
   *                     while this file counts sets in halves, so 10.5, 18.5, 29.5, 42.5 and 4.5
   *                     matched no tier and were reported as the LAST tier in the list. Grip and
   *                     forearms sat at 18.5 reading "unclear: insufficient data, or potentially
   *                     less hypertrophy" in production.
   *
   * The load-bearing case reproduces Pelland's own worked example (5 squat + 5 squat + 5 leg press
   * = direct 10, fractional 12.5, frequency 2 and 2.5) from a two-lift catalogue built in the file,
   * so the instrument is checked against the paper rather than against itself. Watched refusing in
   * both directions before being trusted: restoring the max-based lookup fails 10 cases, restoring
   * the units bug fails 2. */
  ['coverage-tests', process.execPath, ['--experimental-strip-types', 'src/lib/gym/coverage.test.ts']],
  ['prep-analyse-tests', process.execPath, ['--experimental-strip-types', 'src/lib/prep/analyse.test.ts']],
  ['prep-speech-tests', process.execPath, ['--experimental-strip-types', 'src/lib/prep/speech.test.ts']],
  /* THE STRENGTH GATE. Added 2026-08-31, after three adversarial reviews found that nothing in this
   * repo graded the one thing the programme is for.
   *
   * gym-targets grades per-muscle fractional sets against Pelland's Table 3, which is HYPERTROPHY.
   * C2 says the project is for lower-body STRENGTH, which is Table 4, denominated per assessed
   * exercise on a scale of 1 to 5+ rather than 4 to 42. Graded only by the hypertrophy gate, a
   * candidate printed GREEN while moving the back squat from 19.5 to 28.5 fractional strength sets
   * against a point of detectable increments of about 4: a 46% regression on the priority, certified.
   *
   * It fails on two things only, and being past the top tier is not one of them. Pelland 4.3 says
   * sets past that point still buy strength, just less than the study could detect, and a fabricated
   * ceiling in this repo already cost 25 to 43 refused partner exercises per block once. So: a
   * priority lift below the minimum effective dose of 1, or a lift moving FURTHER from the optimum
   * than content/gym/strength-baseline.json accepted. A bad-but-stable number is a judgement someone
   * made; a number moving the wrong way is a new decision and needs a person. */
  /* GYM-STRENGTH IS OUT OF THE GATES, 2026-09-06, on his word and on the research. It graded every
   * leg lift against Pelland 2026 Table 4, which is a per-LIFT strength curve whose own authors say
   * the flat part is mostly people learning a new test, and it went red on 2026-09-05 because a
   * step-back lunge added half a set of quad work: a per-muscle choice failed on a per-lift table. The
   * script still runs by hand as a REPORT. His ruling on gates, 2026-09-06: a gate may enforce his
   * rulings, the layout of his gym, and code correctness. A gate may never enforce a paper. */

  /* GYM-TARGETS WAS DESCRIBED IN THE COMMENT ABOVE FOR FOUR DAYS AND NEVER PUT IN THIS LIST. The
   * paragraph explaining what it grades, and why it is not sufficient on its own, was written when
   * gym-strength was added; the gate itself was left out of GATES, so nothing ran it and the whole
   * per-muscle band file could have drifted with every check passing. Wired 2026-08-31. This is the
   * meta-law in .agents/ENGINEERING.md in its purest form: a rule that does not execute is
   * decoration, and a paragraph of prose ABOUT a gate is not the gate. */
  /* GYM-TARGETS WENT OUT OF THIS LIST AND CAME BACK ON THE SAME DAY, 2026-09-01, which is the
   * contract it was taken out under rather than a reversal.
   *
   * It was rewritten that morning to grade DIRECT sets against one quoted floor (Iversen 2021: "at
   * least four sets per week" per muscle) instead of fractional sets against sixteen hand-tuned
   * bands, and the week then live failed it on five muscles. It was held out while the programme was
   * rebuilt, because a gate expected to fail cannot signal a regression and a permanently red
   * pre-push hook is a hook somebody deletes.
   *
   *   adductors  3 -> 6    upper-back  3 -> 6    triceps  3 -> 6    front-delts  3 -> 6
   *   erectors   0 -> 6    and this one took a correction and a question, not a rebuild
   *
   * THE ERECTOR FIX IS THE ONE WORTH READING. The rebuild's first version gave them six sets of
   * 45-degree back extension, on an override that named them a prime mover and that carried a
   * `jointActionNote` saying nobody had confirmed it. Checked: with the spine held flat the joint
   * action is HIP extension and the erectors work isometrically, the same role they have in the
   * squat, the row and the RDL, where this catalogue calls them secondary. So the claim was
   * corrected, this gate stayed red on one muscle, and the fix went to him as a question rather than
   * into a number. He answered in six minutes, the `spinal-extension` group exists, and all sixteen
   * muscles clear the floor.
   *
   * DO NOT "FIX" A FUTURE FAILURE BY LOOSENING THE FLOOR, by deleting a target, or by putting an
   * isometric muscle back on a prime-mover list. The floor is quoted from a saved paper, a deleted
   * target is a fact made invisible, and the third is the exact claim that was found false here. */
  /* GYM-TARGETS IS GONE, 2026-09-03, and the two paragraphs above it are kept as the record of why it
   * existed. The audit in HealthOS/knowledge/AUDIT-2026-09-03-THE-PROGRAMME-AND-WHY-IT-WILL-NOT-LAND.md
   * found that grading sixteen muscles against a direct-set floor was a hypertrophy instrument applied
   * to a strength goal, that it misread both papers it quoted (Iversen never counts direct-only sets;
   * Pelland's tiers are fractional and the paper recommends fractional), and that it was the mechanism
   * behind the fix-and-break loop: eleven muscles pinned at exactly the floor meant every swap dropped
   * one of them under it. The week is graded per LIFT now, in content/gym/validate.mjs: every main
   * lift three sets, every session scheduled twice, and the structure frozen until the review date.
   * Per-muscle fractional sets are still REPORTED by gym-coverage below and on /health?s=volume. */

  /* GYM-ORDER, wired 2026-08-31, the day a programme first satisfied it. It asserts every movement
   * pattern gets a slot in the first two blocks of some day, on Nunes 2021: strength gains are
   * largest in whatever is performed first (ES 0.32, p = 0.034) while order does nothing for size
   * (ES 0.03, p = 0.862). It was written the same day and deliberately held out of this list,
   * because the programme then live FAILED it on single-leg and on chest and a gate expected to fail
   * cannot signal a regression. Same contract as the two dated baselines. */
  ['gym-order', process.execPath, ['scripts/gym-order.mjs']],

  /* The coverage suite runs once, above, as `coverage-tests`; a second entry here ran it twice. */
  ['gym-coverage', process.execPath, ['scripts/gym-coverage.mjs']],
  ['gym-catalogue', process.execPath, ['scripts/gym-catalogue.mjs']],
];

/* --no-build, for CI only. See the header: the build prerenders pages that query Neon, so it cannot
 * run without a live connection string, and Vercel already builds every push. Removed from the list
 * rather than skipped inside the loop, so the closing GREEN line lists what actually ran and cannot
 * name a gate that did not. */
const GATES_TO_RUN = noBuild ? GATES.filter(([name]) => name !== 'build') : GATES;

const results = [];
for (const [name, cmd, args] of GATES_TO_RUN) {
  process.stdout.write(`  ${name} ... `);
  /* stdio 'pipe' and NOT inherit, so a gate cannot flood the terminal and push the verdict off the
   * top of the screen. Output is kept and printed only for whatever failed, which is the only output
   * anyone wanted anyway. */
  const r = spawnSync(cmd, args, { encoding: 'utf8', shell: process.platform === 'win32' });
  const code = r.status === null ? 1 : r.status;
  results.push({ name, code, out: `${r.stdout || ''}${r.stderr || ''}` });
  console.log(code === 0 ? 'ok' : `FAILED (exit ${code})`);
  // Stop at the first failure. Running lint against a tree that will not typecheck wastes a minute
  // and buries the real error under a second one.
  if (code !== 0) break;
}

const failed = results.find((r) => r.code !== 0);
console.log('-'.repeat(70));

if (failed) {
  // The tail of the failing gate only, because that is where every one of these tools puts its error.
  const lines = failed.out.split(/\r?\n/).filter(Boolean);
  for (const l of lines.slice(-25)) console.log(`  ${l}`);
  console.log('-'.repeat(70));
  console.log(`RED. ${failed.name} exited ${failed.code}. Nothing after it ran. Do not push.`);
  process.exit(1);
}

/* THE PROBE RUNS HERE NOW, 2026-12-21. Until then `--probe <url>` was parsed and used only to hide
 * the line saying the probe had not run: it ran nothing. The night audit of 2026-12-20 named "the
 * probe is in no gate" as the lesson most likely to break next, because every button-level fix (swap,
 * skip, refused set back in the box, offline queue, take it out) is asserted only by probe-gym.js and
 * GymClient.tsx changes every few days.
 *
 * After a build, unless --no-probe: a fresh `next start` on a free port, a THROWAWAY headless Chrome
 * with an empty temp profile on its own debugging port (never his Chrome on 9222, and killed after),
 * then the probe and both reload pairs. The probe stubs every write (see run-probe-gym.mjs); the
 * server reads his real data, which is what the cards are built from. `--probe <url>` still probes a
 * server you started yourself. */
const wantProbe = !noBuild && !argv.includes('--no-probe');
if (wantProbe || probeAt) {
  const pr = await runProbe(probeAt);
  console.log(pr.ok ? `  probe ... ok (${pr.summary})` : `  probe ... FAILED`);
  if (!pr.ok) {
    console.log('-'.repeat(70));
    for (const l of pr.out.split(/\r?\n/).filter(Boolean).slice(-25)) console.log(`  ${l}`);
    console.log('-'.repeat(70));
    console.log(`RED. the probe failed (${pr.summary}). Do not push.`);
    process.exit(1);
  }
  results.push({ name: 'probe', code: 0 });
}

console.log(`GREEN. ${results.map((r) => r.name).join(', ')} all exited 0.`);
/* A green run with the build skipped must not read as a green build. Said before the probe note,
   because it is the larger omission of the two. */
if (noBuild) {
  console.log('');
  console.log('THE BUILD DID NOT RUN (--no-build). This says typecheck, lint and the suites pass.');
  console.log('It says nothing about whether the site compiles or whether the content validators');
  console.log('accept the data, both of which live in `pnpm build`. Vercel runs that on every push.');
  console.log('');
}
if (!wantProbe && !probeAt) {
  console.log('The probe did not run. Green here means the code is consistent with itself, which is');
  console.log('what every gate that missed a real bug also meant. Run node scripts/verify.mjs without');
  console.log('--no-build or --no-probe to press the buttons too.');
}
process.exit(0);

async function freePort() {
  const net = await import('node:net');
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

async function waitFor(url, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { const r = await fetch(url); if (r.ok) return true; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

function killTree(child) {
  if (!child || child.exitCode != null) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else child.kill('SIGKILL');
}

async function runProbe(givenUrl) {
  const { spawn } = await import('node:child_process');
  const { existsSync, mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  let server = null, chrome = null, profile = null;
  try {
    let url = givenUrl;
    if (!url) {
      const port = await freePort();
      url = `http://localhost:${port}`;
      server = spawn('pnpm', ['exec', 'next', 'start', '--port', String(port)], { shell: process.platform === 'win32', stdio: 'ignore' });
      if (!(await waitFor(`${url}/gym`, 60000))) return { ok: false, summary: 'the local server never answered /gym', out: '' };
    }
    const chromePath = [
      process.env.CHROME_PATH,
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
      '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    ].find((p) => p && existsSync(p));
    if (!chromePath) return { ok: false, summary: 'no Chrome found (set CHROME_PATH, or pass --no-probe and say so)', out: '' };
    const cdp = await freePort();
    profile = mkdtempSync(join(tmpdir(), 'verify-probe-'));
    chrome = spawn(chromePath, ['--headless=new', `--remote-debugging-port=${cdp}`, `--user-data-dir=${profile}`,
      '--no-first-run', '--no-default-browser-check', '--window-size=390,844', 'about:blank'], { stdio: 'ignore' });
    if (!(await waitFor(`http://127.0.0.1:${cdp}/json/version`, 20000))) return { ok: false, summary: 'the throwaway Chrome never answered', out: '' };
    let out = '';
    const summary = [];
    for (const only of [null, 'swapSurvivesReload', 'queueSurvivesReload']) {
      const r = spawnSync(process.execPath, ['scripts/run-probe-gym.mjs', url, ...(only ? [only] : [])],
        { encoding: 'utf8', env: { ...process.env, CDP_PORT: String(cdp) }, timeout: 300000 });
      out += `${r.stdout || ''}${r.stderr || ''}`;
      const ran = (r.stdout || '').match(/(\d+) ran, (\d+) failed/);
      summary.push(only ? `${only} ${r.status === 0 ? 'pass' : 'FAIL'}` : ran ? `${ran[1]} ran, ${ran[2]} failed` : 'no summary');
      if (r.status !== 0) return { ok: false, summary: summary.join(', '), out };
    }
    return { ok: true, summary: summary.join(', '), out };
  } finally {
    killTree(chrome);
    killTree(server);
    if (profile) { try { rmSync(profile, { recursive: true, force: true }); } catch { /* Chrome may still hold a file */ } }
  }
}
