/* THE BUILD THAT IS ABOUT TO SHIP HAS ITS COLOURS. Runs after `next build`, on Vercel too.
 * On 2026-12-26 Vercel reused its cached copy of globals.css beside a new gym stylesheet: every check had passed on
 * the source, and the live page had no colours and no yellow button. So this reads what was built, never the source:
 * every token globals.css declares in :root must be in it. `node scripts/lint-built-css.mjs [folder]`. */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const folder = process.argv[2] ?? '.next/static';
const files = existsSync(folder) ? readdirSync(folder, { recursive: true }).map(String).filter((f) => f.endsWith('.css')) : [];
if (!files.length) { console.error(`lint-built-css: no stylesheet in ${folder}`); process.exit(1); }
const built = files.map((f) => readFileSync(join(folder, f), 'utf8')).join('\n');
const source = readFileSync('src/app/globals.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const names = new Set([...source.matchAll(/:root\s*\{([^}]*)\}/g)].flatMap((m) => [...m[1].matchAll(/(--[\w-]+)\s*:/g)].map((x) => x[1])));
const missing = [...names].filter((n) => !built.includes(`${n}:`));
if (names.size < 20 || missing.length) {
  console.error(`FAIL lint-built-css: the built stylesheet is not made from this globals.css. Missing: ${missing.join(', ') || `only ${names.size} tokens read`}`);
  process.exit(1);
}
console.log(`built css: all ${names.size} tokens of globals.css are in it`);