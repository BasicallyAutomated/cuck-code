-- Claude Code's own transcript files this app has read (2026-11-20: Claude Code and this app). One row per file under a Claude account's config folder (`projects/<folder>/<id>
-- .jsonl`): how far it has been read (`byte_offset`, the start of a turn not finished yet), the session it shows as,
-- and where it came from: `app` (a session of this app ran it as an engine run: its turns are saved by the relay, so
-- only what a terminal adds later is read) or `terminal` (Claude Code run by hand under the account's folder in a
-- project's folder: a session of its own here). `unmatched`: no project's folder holds its working folder. Ids, a
-- path and an offset only: the turns themselves are saved as the session's turns. A session deleted here is not read
-- again (`session_id` set null, the row kept).
create table engine_claude_transcripts (
  path text primary key check (length(path) between 1 and 4096),
  user_id uuid not null references users (id) on delete cascade,
  account_id uuid not null references ai_accounts (id) on delete cascade,
  engine_session_id text not null check (length(engine_session_id) between 1 and 200),
  session_id uuid references agent_sessions (id) on delete set null,
  project_id text check (project_id is null or length(project_id) between 1 and 80),
  origin text not null check (origin in ('app', 'terminal', 'unmatched')),
  byte_offset integer not null check (byte_offset >= 0),
  updated_at timestamptz not null
);
create index engine_claude_transcripts_session on engine_claude_transcripts (session_id);
