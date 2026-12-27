-- A chat on a harness that is another program registered through server/features/chat-harnesses (2026-11-29:
--; src/api/contract/chat-harnesses.ts).
-- Null: this app's agent, or Claude Code when `claude_code` is 1 (0009). Set by the person's pick only (runs-on), and
-- `claude_code` is 0 whenever it is set: one harness answers a chat.
alter table agent_sessions add column harness text check (harness is null or harness in ('opencode', 'codex'));

-- A chat's own conversation in a registered harness, per account (as engine_claude_sessions, 0002 of the engines
-- module, keeps Claude Code's): the next turn resumes it there. Ids only; the conversation stays in the harness's own
-- folder for that account. Deleting the chat deletes the row.
create table engine_harness_sessions (
  session_id uuid not null references agent_sessions (id) on delete cascade,
  harness text not null check (harness in ('opencode', 'codex')),
  account_id text not null check (length(account_id) between 1 and 100),
  engine_session_id text not null check (length(engine_session_id) between 1 and 200),
  model_id text check (model_id is null or length(model_id) between 1 and 300),
  updated_at timestamptz not null,
  primary key (session_id, harness, account_id)
);
