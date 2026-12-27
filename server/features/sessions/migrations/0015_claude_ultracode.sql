-- Ultracode on a Claude Code session (2026-11-28: a Claude Code session in Cuck Code has every setting Claude
-- Code has): Claude plans a multi-agent workflow for each substantive task. The per-session switch (0, the default:
-- off); a run passes it as `--settings {"ultracode":true}` (code.claude.com workflows › Let Claude decide with
-- ultracode). It uses more of the account's usage.
alter table agent_sessions add column claude_ultracode integer not null default 0 check (claude_ultracode in (0, 1));
