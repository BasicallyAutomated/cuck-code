-- A session runs on Claude Code only when the person started it as one (2026-11-24: a switch, never routing).
-- 0: this app's agent (every existing session); 1: a Claude Code session, set by the person in the session's Runs on.
alter table agent_sessions add column claude_code integer not null default 0 check (claude_code in (0, 1));
