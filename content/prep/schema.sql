-- Practice tool for one upcoming interview at a time. Same Neon database as the gym (GYM_DATABASE_URL).
--
-- THE CONTENT LIVES HERE, NOT IN THE REPO. This repo is public; the questions, his stories and the
-- interviewers' names are not. A session loads a set from the private job-search folder with a
-- script outside this repo, and updates rows without a deploy.
--
-- Idempotent: safe to run again.

create table if not exists prep_set (
  id          text primary key,               -- short slug, no employer name needed
  title       text not null,
  starts_at   timestamptz,                    -- the interview instant (Postgres keeps UTC; the local
                                              -- time with its offset is data.startsAtLocal)
  data        jsonb not null,                 -- questions, numbers, values, askThem, mine (prompts)
  active      boolean not null default true,
  updated_at  timestamptz not null default now()
);

create table if not exists prep_attempt (
  id          bigserial primary key,
  set_id      text not null references prep_set(id),
  qid         text not null,                  -- question id, or "<qid>.f<n>" for a follow-up
  said        text not null,
  seconds     int  not null,
  ticks       jsonb not null default '[]',    -- indexes of "covers" items he ticked
  stats       jsonb not null default '{}',    -- words, wpm, fillers, hit, missed, traps
  feedback    text,                           -- written later by the assistant reading the attempt
  created_at  timestamptz not null default now()
);
-- One id per answer, made on the phone, so a retried save cannot write the same answer twice.
alter table prep_attempt add column if not exists client_id text;
create unique index if not exists prep_attempt_client on prep_attempt (client_id);
create index if not exists prep_attempt_set_q on prep_attempt (set_id, qid, created_at desc);

create table if not exists prep_mine (
  set_id      text not null references prep_set(id),
  key         text not null,                  -- matches data.mine[].key
  body        text not null,
  updated_at  timestamptz not null default now(),
  primary key (set_id, key)
);
