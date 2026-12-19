#!/usr/bin/env node
/* Applies content/bar/schema.sql to the gym's Neon database. Idempotent.
 *   node content/bar/migrate.mjs */
import { readFileSync } from 'node:fs';
import { neon } from '@neondatabase/serverless';

const env = readFileSync(new URL('../../.env.local', import.meta.url), 'utf8');
const url = process.env.GYM_DATABASE_URL || /^GYM_DATABASE_URL=(.*)$/m.exec(env)?.[1]?.trim().replace(/^"|"$/g, '');
if (!url) throw new Error('GYM_DATABASE_URL is not set');
const sql = neon(url);

const text = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8')
  .split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
for (const stmt of text.split(';').map((s) => s.trim()).filter(Boolean)) await sql.query(stmt);
const rows = await sql`select table_name from information_schema.tables where table_name like 'bar_%' order by 1`;
console.log('bar tables:', rows.map((r) => r.table_name).join(', '));
