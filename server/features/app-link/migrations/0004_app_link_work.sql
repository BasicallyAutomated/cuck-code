-- Handed-off work reported back (P.6, P.7; ../work.ts): every hub task handed off to a session here becomes one piece
-- of work, checked by the verifier when the agent's turn ends and reported to the hub (`POST /app/work/done`) until the
-- hub acknowledges it. Kept in the database so a relaunch picks each one up where it was: a turn still running is
-- waited on, a report decided but not acknowledged is sent again with the same body. Local mode (SQLite); written in
-- the shared subset, so Postgres reads it too.
create table app_link_work (
  work_id text primary key check (length(work_id) between 1 and 200),
  hub_task_id text not null check (length(hub_task_id) between 1 and 200),
  project_id text not null check (length(project_id) between 1 and 200),
  session_id text not null check (length(session_id) between 1 and 200),
  title text not null check (length(title) between 1 and 300),
  -- The definition of done the verifier checks: the hand-off's acceptance notes, else its description.
  goal text not null,
  -- working: the agent's turn (`turn_id`) runs; verifying: the verifier runs; reporting: the outcome is decided and
  -- waits for the hub's acknowledgement; reported: the hub answered (`moved`).
  state text not null check (state in ('working', 'verifying', 'reporting', 'reported')),
  turn_id text not null,
  attempts integer not null check (attempts >= 1),
  max_attempts integer not null check (max_attempts between 1 and 10),
  outcome text check (outcome in ('done', 'failed')),
  summary text,
  -- This install's report number, given when the outcome is decided (1, 2, 3…).
  seq integer,
  decided_at timestamptz,
  report_tries integer not null default 0 check (report_tries >= 0),
  next_report_at timestamptz,
  last_report_error text,
  moved integer check (moved in (0, 1)),
  moved_reason text,
  reported_at timestamptz,
  created_at timestamptz not null,
  updated_at timestamptz not null
);
create index app_link_work_state on app_link_work (state, next_report_at);
create unique index app_link_work_seq on app_link_work (seq);
