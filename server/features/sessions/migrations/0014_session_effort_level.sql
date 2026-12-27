-- xhigh (2026-11-28: a Claude Code session in Cuck Code has every effort Claude Code has: low, medium, high,
-- xhigh, max). `effort` (0011) is checked against four levels and SQLite cannot change a check in place; rebuilding
-- agent_sessions would cascade-delete its messages and turns under foreign keys. So the choice moves to a new column
-- with the five, copied once; `effort` stays, unread.
alter table agent_sessions add column effort_level text check (effort_level is null or effort_level in ('low', 'medium', 'high', 'xhigh', 'max'));
update agent_sessions set effort_level = effort where effort is not null;
