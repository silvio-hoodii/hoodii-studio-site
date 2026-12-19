-- The home bar at /bar. Same Neon database as the gym (GYM_DATABASE_URL). Recipes are in
-- content/bar/bar.json; these tables hold only what he sets on the page.
--
-- Idempotent: safe to run again (node content/bar/migrate.mjs).

-- One row per item in bar.json `items`, written the first time he taps it. No row = not checked yet.
create table if not exists bar_item (
  id          text primary key,
  level       text not null check (level in ('have', 'low', 'out')),
  updated_at  timestamptz not null default now()
);

-- Answers to bar.json `facts` (Mr Perkins tonic or soda, goma good or bad).
create table if not exists bar_fact (
  key         text primary key,
  value       text not null,
  updated_at  timestamptz not null default now()
);

-- "How was it?" after a drink: a verdict, a note, or both. Read by scripts/bar-notes.mjs.
create table if not exists bar_pour (
  id          bigserial primary key,
  drink       text not null,
  verdict     text check (verdict in ('liked', 'ok', 'no')),
  note        text,
  client_id   text unique,
  handled_at  timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists bar_pour_drink on bar_pour (drink, created_at desc);
