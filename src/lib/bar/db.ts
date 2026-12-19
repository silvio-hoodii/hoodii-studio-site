import 'server-only';
import { neon } from '@neondatabase/serverless';
import type { Facts, Level, Levels, Verdict } from './content';

/* Same database as the gym; tables in content/bar/schema.sql. Reads are public like the gym's
 * (nothing here is private: bottle levels and how a drink went); writes need the cookie, checked in
 * src/proxy.ts and again in each route. */
const DATABASE_URL = process.env.GYM_DATABASE_URL || process.env.KITCHEN_DATABASE_URL;
if (!DATABASE_URL) throw new Error('GYM_DATABASE_URL is not set');
const sql = neon(DATABASE_URL);

export type Pour = { id: number; drink: string; verdict: Verdict | null; note: string | null; at: string };

export async function readState(): Promise<{ levels: Levels; facts: Facts; pours: Pour[] }> {
  const [items, facts, pours] = await Promise.all([
    sql`select id, level from bar_item`,
    sql`select key, value from bar_fact`,
    sql`select id, drink, verdict, note, created_at from bar_pour order by created_at desc limit 200`,
  ]);
  return {
    levels: Object.fromEntries(items.map((r) => [String(r.id), r.level as Level])),
    facts: Object.fromEntries(facts.map((r) => [String(r.key), String(r.value)])),
    pours: pours.map((r) => ({
      id: Number(r.id),
      drink: String(r.drink),
      verdict: (r.verdict as Verdict | null) ?? null,
      note: r.note == null ? null : String(r.note),
      at: new Date(r.created_at as string).toISOString(),
    })),
  };
}

export async function setLevel(id: string, level: Level | null) {
  if (level === null) await sql`delete from bar_item where id = ${id}`;
  else
    await sql`insert into bar_item (id, level) values (${id}, ${level})
      on conflict (id) do update set level = excluded.level, updated_at = now()`;
}

export async function setFact(key: string, value: string | null) {
  if (value === null) await sql`delete from bar_fact where key = ${key}`;
  else
    await sql`insert into bar_fact (key, value) values (${key}, ${value})
      on conflict (key) do update set value = excluded.value, updated_at = now()`;
}

/* client_id is made on the phone once per entry, so a retried save finds the row and returns it. */
export async function addPour(p: { drink: string; verdict: Verdict | null; note: string | null; clientId: string | null }): Promise<Pour> {
  const rows = await sql`
    insert into bar_pour (drink, verdict, note, client_id)
    values (${p.drink}, ${p.verdict}, ${p.note}, ${p.clientId})
    on conflict (client_id) do update set client_id = excluded.client_id
    returning id, drink, verdict, note, created_at`;
  const r = rows[0]!;
  return {
    id: Number(r.id),
    drink: String(r.drink),
    verdict: (r.verdict as Verdict | null) ?? null,
    note: r.note == null ? null : String(r.note),
    at: new Date(r.created_at as string).toISOString(),
  };
}
