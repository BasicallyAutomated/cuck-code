-- What a code session was made from (A5.13; server/features/forks): a fork of another session from one of its steps,
-- or a replay of its recording with another model. One row per made session. No row-level security of its own:
-- sessions are their person's, so the routes read a lineage only after the caller's own read of the session passed
-- (the sessions' row-level security), and write it only for a session they just made.

create table code_session_lineage (
  session_id uuid primary key references agent_sessions (id) on delete cascade,
  source_session_id uuid not null references agent_sessions (id) on delete cascade,
  kind text not null check (kind in ('fork', 'replay')),
  from_turn_id uuid,
  from_step_index integer check (from_step_index >= 0),
  model_id text,
  -- A replay's matched counts ({exact, sameTool, unmatched}); null for a fork.
  matched jsonb,
  created_at timestamptz not null,
  check ((kind = 'fork') = (matched is null))
);
create index code_session_lineage_source on code_session_lineage (source_session_id, created_at);
