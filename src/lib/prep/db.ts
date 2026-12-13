import 'server-only';
import { neon } from '@neondatabase/serverless';
import type { Attempt, PrepSet, SetData } from './types';

/* Same database as the gym; tables in content/prep/schema.sql. Every read here sits behind the
 * cookie (src/proxy.ts gates /prep pages and /prep/api), because unlike the gym this content is
 * private. */
const DATABASE_URL = process.env.GYM_DATABASE_URL || process.env.KITCHEN_DATABASE_URL;
if (!DATABASE_URL) throw new Error('GYM_DATABASE_URL is not set');
const sql = neon(DATABASE_URL);

function toSet(r: Record<string, unknown> | undefined): PrepSet | null {
  if (!r) return null;
  return {
    id: String(r.id),
    title: String(r.title),
    startsAt: r.starts_at ? new Date(r.starts_at as string).toISOString() : null,
    data: r.data as SetData,
  };
}

export async function activeSet(): Promise<PrepSet | null> {
  const rows = await sql`
    select id, title, starts_at, data from prep_set where active order by updated_at desc limit 1`;
  return toSet(rows[0]);
}

/** Any set, active or not: writes go to the set the page was opened on. */
export async function setById(id: string): Promise<PrepSet | null> {
  if (!id) return null;
  const rows = await sql`select id, title, starts_at, data from prep_set where id = ${id}`;
  return toSet(rows[0]);
}

export async function attempts(setId: string): Promise<Attempt[]> {
  const rows = await sql`
    select id, qid, said, seconds, ticks, stats, feedback, created_at
    from prep_attempt where set_id = ${setId} order by created_at desc limit 400`;
  return rows.map((r) => ({
    id: Number(r.id),
    qid: String(r.qid),
    said: String(r.said),
    seconds: Number(r.seconds),
    ticks: (r.ticks as number[]) ?? [],
    stats: (r.stats as Attempt['stats']) ?? {},
    feedback: r.feedback == null ? null : String(r.feedback),
    createdAt: new Date(r.created_at as string).toISOString(),
  }));
}

export async function mine(setId: string): Promise<Record<string, { body: string; updatedAt: string }>> {
  const rows = await sql`select key, body, updated_at from prep_mine where set_id = ${setId}`;
  const out: Record<string, { body: string; updatedAt: string }> = {};
  for (const r of rows) out[String(r.key)] = { body: String(r.body), updatedAt: new Date(r.updated_at as string).toISOString() };
  return out;
}

/* client_id is made on the phone once per answer: a retry after a lost response finds the row
 * already there and returns it instead of writing a second one. */
export async function addAttempt(a: { setId: string; qid: string; clientId: string | null; said: string; seconds: number; ticks: number[]; stats: object }) {
  const ins = await sql`
    insert into prep_attempt (set_id, qid, client_id, said, seconds, ticks, stats)
    values (${a.setId}, ${a.qid}, ${a.clientId}, ${a.said}, ${a.seconds}, ${JSON.stringify(a.ticks)}::jsonb, ${JSON.stringify(a.stats)}::jsonb)
    on conflict (client_id) do nothing
    returning id, created_at`;
  const rows = ins.length ? ins : await sql`select id, created_at from prep_attempt where client_id = ${a.clientId}`;
  return { id: Number(rows[0]?.id), createdAt: new Date(rows[0]?.created_at as string).toISOString() };
}

export async function saveMine(setId: string, key: string, body: string) {
  await sql`
    insert into prep_mine (set_id, key, body) values (${setId}, ${key}, ${body})
    on conflict (set_id, key) do update set body = excluded.body, updated_at = now()`;
}
