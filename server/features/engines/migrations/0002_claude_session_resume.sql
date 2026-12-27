-- A session's own Claude Code session (2026-11-20: a project's sessions run on its Claude account). Each
-- reply is one run of the `claude` binary under that account's config folder; the next reply resumes the engine's own
-- session by this id (`--resume`), so the conversation continues there. Keyed by the account too: Claude Code keeps
-- its sessions in that account's folder, so another account starts afresh (it never reads the first one's folder).
-- Ids only: nothing of the conversation, nothing of the sign-in. Deleting the session deletes the row.
create table engine_claude_sessions (
  session_id uuid not null references agent_sessions (id) on delete cascade,
  account_id uuid not null references ai_accounts (id) on delete cascade,
  engine_session_id text not null check (length(engine_session_id) between 1 and 200),
  updated_at timestamptz not null,
  primary key (session_id, account_id)
);
