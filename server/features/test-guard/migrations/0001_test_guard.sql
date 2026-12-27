-- Test protection's record per session (round two, lane TESTS; A5.45; server/features/test-guard): the commit of the
-- tree when the current turn started (`state.baseCommit`: what "an existing test" and "what the turn changed" are
-- measured against, shell commands included), whether the next turn must take a new one (`state.stale`), and the test
-- files the session itself created (`state.own`: its own to keep editing, across turns and restarts). Its owner is a
-- column of its own (no foreign key of its own: the session's row names its person, and goes with the session).
--
-- Both dialects (L.7): the table is in the shared subset, like code_session_repro_first. No row-level security of its
-- own: a session is its person's, and the row is read only through that person's session wiring.

create table code_session_test_guard (
  session_id uuid primary key references agent_sessions (id) on delete cascade,
  owner_user_id uuid not null,
  state jsonb not null,
  updated_at timestamptz not null
);
