-- The file-state ledger (round two, HORIZON, A5.46; packages/agent-runtime/src/journal/file-state.ts): one row per
-- file a session's tool step created, modified, examined or deleted, with why (the round's words). Kept outside every
-- summary: a handoff, a compaction and the next session's start read it back (server/features/acceptance/file-state.ts).
-- Appended only, never updated; the reader folds it (one row per path, the strongest op).
--
-- Both dialects (L.7): the shared subset. `session_id` is text with no foreign key: a Claude Code run's ledger may be
-- kept under its own run id. The organisation's, like the session it belongs to.

create table code_file_state (
  id uuid primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  project_id uuid not null,
  session_id text not null,
  turn_id text not null,
  path text not null,
  op text not null check (op in ('created', 'modified', 'examined', 'deleted')),
  why text not null,
  seq integer not null,
  at timestamptz not null
);
create index code_file_state_session on code_file_state (org_id, session_id, seq);
create index code_file_state_project on code_file_state (org_id, project_id, at);
