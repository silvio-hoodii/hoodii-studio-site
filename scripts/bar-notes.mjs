#!/usr/bin/env node
/* What he said about drinks on /bar, and what he marked. Read this before changing a recipe in
 * content/bar/bar.json: his notes are how a recipe changes (the sour's lime went from 1 to ¾ oz
 * on his word at the 12-18 party).
 *
 *   node scripts/bar-notes.mjs              # unhandled notes and verdicts, bottle levels, answers
 *   node scripts/bar-notes.mjs --all        # every note, handled too
 *   node scripts/bar-notes.mjs --handled 3 4
 *
 * Times print with the offset of the row's own instant in Peru (UTC-5, no daylight saving). */
import { readFileSync } from 'node:fs';
import { neon } from '@neondatabase/serverless';

const env = readFileSync(new URL('../.env.local', import.meta.url), 'utf8');
const url = process.env.GYM_DATABASE_URL || /^GYM_DATABASE_URL=(.*)$/m.exec(env)?.[1]?.trim().replace(/^"|"$/g, '');
if (!url) throw new Error('GYM_DATABASE_URL is not set');
const sql = neon(url);
const args = process.argv.slice(2);

if (args[0] === '--handled') {
  const ids = args.slice(1).map(Number).filter(Number.isInteger);
  const rows = await sql`update bar_pour set handled_at = now() where id = any(${ids}) returning id`;
  console.log(`marked handled: ${rows.map((r) => r.id).join(', ') || 'none'}`);
  process.exit(0);
}

const lima = (d) => {
  const t = new Date(new Date(d).getTime() - 5 * 3600e3).toISOString();
  return `${t.slice(0, 10)} ${t.slice(11, 16)} UTC-05:00`;
};
const all = args.includes('--all');
const pours = all
  ? await sql`select * from bar_pour order by created_at`
  : await sql`select * from bar_pour where handled_at is null order by created_at`;
console.log(`# Drinks (${all ? 'all' : 'unhandled'}): ${pours.length}`);
for (const p of pours) console.log(`#${p.id} ${lima(p.created_at)} ${p.drink} ${p.verdict ?? '-'}${p.note ? `: ${p.note}` : ''}${p.handled_at ? ' (handled)' : ''}`);

const items = await sql`select id, level, updated_at from bar_item order by id`;
console.log(`\n# Items he marked: ${items.length}`);
for (const i of items) console.log(`${i.id}: ${i.level} (${lima(i.updated_at)})`);
const facts = await sql`select key, value, updated_at from bar_fact order by key`;
console.log(`\n# Answers: ${facts.length}`);
for (const f of facts) console.log(`${f.key}: ${f.value} (${lima(f.updated_at)})`);
