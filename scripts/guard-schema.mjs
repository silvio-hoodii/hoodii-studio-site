#!/usr/bin/env node
/**
 * REFUSES A PUSH WHOSE CODE NEEDS A COLUMN PRODUCTION DOES NOT HAVE YET.
 *
 *   node scripts/guard-schema.mjs            (pre-push runs it)
 *   node scripts/guard-schema.mjs --selftest
 *
 * Added 2026-12-21 with `client_key`. The code that reads a new column and the command that adds it are two
 * separate acts, and nothing checked their order: pushed first, every session read, added set and note on
 * /gym would have failed until somebody ran the other one.
 *
 * WHAT IS REQUIRED IS READ OUT OF content/gym/schema.sql, not typed here: every `add column if not exists` and
 * every `create unique index if not exists` in it. A list kept by hand would be the next thing to forget.
 *
 * No database here, or it does not answer: says so and exits 0, the same posture as guard-live-session.mjs.
 */
import { readFileSync } from 'node:fs';
import { neon } from '@neondatabase/serverless';
import { liveDatabaseUrl } from './lib/db-url.mjs';

/** What schema.sql adds to tables that already exist. Pure, for the selftest. */
export function required(sqlText) {
  const bare = sqlText.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--.*$/gm, ' ');
  return {
    columns: [...bare.matchAll(/alter\s+table\s+(\w+)\s+add\s+column\s+if\s+not\s+exists\s+(\w+)/gi)].map((m) => `${m[1]}.${m[2]}`),
    indexes: [...bare.matchAll(/create\s+unique\s+index\s+if\s+not\s+exists\s+(\w+)/gi)].map((m) => m[1]),
  };
}

const schema = readFileSync(new URL('../content/gym/schema.sql', import.meta.url), 'utf8');

if (process.argv.includes('--selftest')) {
  const got = required(`/* alter table no add column if not exists no text; */
    alter table a add column if not exists b text;
    alter table  a  add column if not exists c real not null default 1; -- alter table no add column if not exists x int
    create unique index if not exists a_b on a (b); create index if not exists a_c on a (c);`);
  const real = required(schema);
  const ok = JSON.stringify(got) === JSON.stringify({ columns: ['a.b', 'a.c'], indexes: ['a_b'] })
    && real.columns.includes('gym_set.client_key') && real.indexes.includes('gym_note_client_key');
  console.log(ok ? 'guard-schema selftest: correct.' : `guard-schema selftest FAIL: ${JSON.stringify({ got, real })}`);
  process.exit(ok ? 0 : 1);
}

const url = liveDatabaseUrl();
if (!url) {
  console.log('guard-schema: SKIPPED. No DATABASE_URL here, so the live columns cannot be read. Not a pass.');
  process.exit(0);
}
const need = required(schema);
let have;
try {
  const sql = neon(url);
  const cols = await sql`select table_name || '.' || column_name as n from information_schema.columns where table_schema = 'public'`;
  const idx = await sql`select indexname as n from pg_indexes where schemaname = 'public'`;
  have = new Set([...cols, ...idx].map((r) => r.n));
} catch (err) {
  console.log(`guard-schema: COULD NOT ASK. ${err instanceof Error ? err.message : String(err)}`);
  console.log('guard-schema: letting the push through, but nobody checked. Say so out loud.');
  process.exit(0);
}
const missing = [...need.columns, ...need.indexes].filter((n) => !have.has(n));
if (missing.length) {
  console.log(`guard-schema: REFUSED. The live database has no ${missing.join(', ')}.`);
  console.log('This push deploys code that uses them. Apply content/gym/schema.sql first:');
  console.log('  GYM_DATABASE_URL=... node content/gym/apply-schema.mjs');
  process.exit(1);
}
console.log(`guard-schema: ok, ${need.columns.length} columns and ${need.indexes.length} unique indexes are live.`);
