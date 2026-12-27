-- Reproduction-first (round two, lane TESTS; A5.45; server/features/repro-first): one row per session whose bug fix
-- runs under the mode. The policy's whole record (ReproRecord, packages/agent-runtime/src/modes/repro-first.ts: the
-- phase, the pre-fix tree's commit, the repro files, their run on the pre-fix tree, the hashes they were proven with,
-- the run on the fix, what was tried when the bug could not be reproduced) is the row's `record`; its owner is a column
-- of its own (no foreign key of its own: the session's row names its person, and goes with the session).
--
-- Both dialects (L.7): the table is in the shared subset, like code_session_tests_first. No row-level security of its
-- own: a session is its person's, and the row is read only through that person's session wiring.

create table code_session_repro_first (
  session_id uuid primary key references agent_sessions (id) on delete cascade,
  owner_user_id uuid not null,
  record jsonb not null,
  updated_at timestamptz not null
);
