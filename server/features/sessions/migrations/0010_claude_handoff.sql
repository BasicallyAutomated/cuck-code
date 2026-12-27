-- Carrying a session's conversation into Claude Code (2026-11-24). `claude_carry`: the per-session setting (1, the default: on). The handoff
-- table keeps, per session, the newest turn Claude Code has seen (`seen`, key '') and the summaries made of ranges of
-- turns it had not (`summary`, key 'firstTurnId..lastTurnId'), so one range is summarised once. Text of a summary only.
alter table agent_sessions add column claude_carry integer not null default 1 check (claude_carry in (0, 1));
create table engine_claude_handoff (
  session_id uuid not null references agent_sessions (id) on delete cascade,
  kind text not null check (kind in ('seen', 'summary')),
  key text not null check (length(key) <= 100),
  value text not null check (length(value) <= 40000),
  updated_at timestamptz not null,
  primary key (session_id, kind, key)
);
