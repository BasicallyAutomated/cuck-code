-- Usage recovery (2026-12-13): a chat can resume itself after a harness usage limit and cycle between accounts.
-- Both settings default off. `account_cycle` is the chat's explicit ordered list of account ids it may cycle through, a
-- JSON array of ids (the same shape as machines_off); '[]' means no account is eligible.
alter table agent_sessions add column auto_resume boolean not null default false;
alter table agent_sessions add column account_cycling boolean not null default false;
alter table agent_sessions add column account_cycle text not null default '[]';
-- The current recovery generation of a chat: a new usage failure or a Cancel bumps it, so a scheduled job that carries an
-- older generation recognises it has been replaced and does nothing.
alter table agent_sessions add column recovery_generation integer not null default 0;

-- One pending recovery per chat (absent row: none). It is durable so a restart keeps the schedule; `run_at` is the
-- scheduled UTC instant (ISO text) at which recovery should run, `account_id` the account the continuation runs as (null:
-- the chat's own pick), `failed_turn_id` the turn the usage limit stopped, which is continued, never re-sent.
create table session_recoveries (
  session_id text primary key references agent_sessions(id) on delete cascade,
  generation integer not null,
  state text not null check (state in ('waiting', 'running')),
  run_at text not null,
  account_id text,
  failed_turn_id text not null
);

-- Per-account hold for automation only (an unknown reset is null and stays unavailable to automation until the account
-- is used successfully or manually reset; manual use is never blocked by it).
create table account_automation_holds (
  account_id text primary key,
  resets_at text,
  held_at text not null
);
