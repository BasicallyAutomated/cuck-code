-- Tests-first mode (A5.10; server/features/tests-first): one row per session the mode is on for. The policy's whole
-- record (TestsFirstRecord, packages/agent-runtime/src/modes/tests-first.ts: phase, test files, proof, the hashes
-- shown and the hashes approved) is the row's `record`; its owner is a column of its own, so the answer route checks
-- it in one place (no foreign key of its own: the session's row names its person, and goes with the session). `base_commit` is the tree when the mode was switched on (what "changed since the task began" is
-- measured against); `refusal` is why the last check at a turn's end refused (shown on the card).
--
-- Both dialects (L.7): the table is in the shared subset. No row-level security of its own: a session is its
-- person's, so the routes read a row only after the caller's own read of the session passed (the sessions' row-level
-- security on Postgres, the one local person on SQLite).

create table code_session_tests_first (
  session_id uuid primary key references agent_sessions (id) on delete cascade,
  owner_user_id uuid not null,
  record jsonb not null,
  base_commit text,
  refusal text,
  updated_at timestamptz not null
);
