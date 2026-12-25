#!/usr/bin/env node
/* Run every gate, capture every exit code, and print ONE unambiguous line.
 *
 *   node scripts/verify.mjs              # every gate, then the button test on a fresh local server
 *   node scripts/verify.mjs --no-probe   # the same without the button test (say so when you use it)
 *   node scripts/verify.mjs --no-build   # everything except `pnpm build` and the button test. CI only
 *
 * WHY THIS EXISTS. Four times in August 2026 a failed build was read as green because a pipe swallowed its exit
 * code ("I read `pnpm build | tail -6` as green"). Here there is nothing left to pipe: the output is short enough
 * to read whole, the last line is GREEN or RED and names the gate, and the exit code agrees with it.
 *
 * NOT wired into `pnpm build`: this runs the build. The pre-push hook and CI run it.
 *
 * `--no-build` is for CI, which holds no database address (Vercel builds every push itself). The closing lines say
 * what did not run, so a green run without the build cannot be read as a green build.
 *
 * The gates that need nothing from each other run at the same time since 2026-12-24; the build and the button test
 * wait for them, because a tree that does not typecheck wastes both. */
import { spawn } from 'node:child_process';

const argv = process.argv.slice(2);
const noBuild = argv.includes('--no-build');
const wantProbe = !noBuild && !argv.includes('--no-probe');

const test = (name, file) => [name, process.execPath, ['--experimental-strip-types', '--no-warnings', file]];

/* First, alone: on 2026-08-09 a dependency was removed by editing package.json, everything passed locally because
 * node_modules was already right, and Vercel refused the lockfile in five seconds. */
const INSTALL = [['install', 'pnpm', ['install', '--frozen-lockfile']]];

const TOGETHER = [
  ['typecheck', 'pnpm', ['typecheck']],
  ['lint', 'pnpm', ['lint']],
  /* Breaks each rule of the content check once and watches it refuse. */
  test('gym-validator-tests', 'content/gym/validate.test.mjs'),
  /* The next weight, the next workout, plates, finding a lift by typing: his own numbers. */
  test('gym-engine-tests', 'src/lib/gym/engine.test.ts'),
  /* The order of the sets, swaps, extras, phone against server, on the real program. */
  test('gym-session-tests', 'src/lib/gym/session.test.ts'),
  /* What the look after a workout may say and change. */
  test('gym-review-tests', 'scripts/gym-review.test.mjs'),
  /* When a workout ended, derived. `--sql` on the same file checks the Postgres half, which needs a database. */
  test('session-end-tests', 'src/lib/gym/session-end.test.ts'),
  /* The pre-push check that the live database has the columns this code needs still reads schema.sql. */
  ['guard-schema-selftest', process.execPath, ['scripts/guard-schema.mjs', '--selftest']],
  test('format-tests', 'src/lib/format.test.ts'),
  /* His clock: two of these cases are workouts he can personally date. */
  test('day-clock-tests', 'src/lib/day.test.ts'),
  /* The login's way back. The must-refuse half is what keeps it from being an open redirect. */
  test('return-to-tests', 'src/lib/return-to.test.ts'),
  test('prep-analyse-tests', 'src/lib/prep/analyse.test.ts'),
  test('prep-speech-tests', 'src/lib/prep/speech.test.ts'),
];
/* `pnpm build` runs `pnpm gates` first: prose, page text, class names, auth, colours, dead CSS, content, routes. */
const BUILD = noBuild ? [] : [['build', 'pnpm', ['build']]];
/* The build just made, on a made-up database, with every write caught (scripts/probe-gym.mjs). */
const PROBE = wantProbe ? [['probe', process.execPath, ['scripts/probe-gym.mjs']]] : [];

const run = ([name, cmd, args]) => new Promise((done) => {
  const t = Date.now();
  let out = '';
  const c = spawn(cmd, args, { shell: process.platform === 'win32' && cmd === 'pnpm', stdio: ['ignore', 'pipe', 'pipe'] });
  c.stdout.on('data', (d) => { out += d; });
  c.stderr.on('data', (d) => { out += d; });
  const end = (code, extra = '') => {
    console.log(`  ${name} ... ${code === 0 ? 'ok' : `FAILED (exit ${code})`} ${Math.round((Date.now() - t) / 1000)} s`);
    done({ name, code, out: out + extra });
  };
  c.on('error', (e) => end(1, String(e)));
  c.on('close', (code) => end(code ?? 1));
});

const passed = [];
for (const group of [INSTALL, TOGETHER, BUILD, PROBE]) {
  const results = await Promise.all(group.map(run));
  const failed = results.filter((r) => r.code !== 0);
  if (failed.length) {
    for (const f of failed) {
      console.log('-'.repeat(70));
      console.log(`${f.name}:`);
      for (const l of f.out.split(/\r?\n/).filter(Boolean).slice(-25)) console.log(`  ${l}`);
    }
    console.log('-'.repeat(70));
    console.log(`RED. ${failed.map((f) => f.name).join(', ')} failed. Nothing after ${failed.length > 1 ? 'them' : 'it'} ran. Do not push.`);
    process.exit(1);
  }
  passed.push(...results.map((r) => r.name));
}
console.log('-'.repeat(70));
console.log(`GREEN. ${passed.join(', ')} all exited 0.`);
if (noBuild) console.log('THE BUILD DID NOT RUN (--no-build), and neither did the button test. This says nothing about whether the site compiles.');
else if (!wantProbe) console.log('The button test did not run (--no-probe). Nobody has pressed anything on /gym.');
process.exit(0);
