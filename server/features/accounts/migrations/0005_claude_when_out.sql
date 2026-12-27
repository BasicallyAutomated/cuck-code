-- What happens when the project's Claude account runs out of usage (2026-11-20). Per project AND person, beside the sessions
-- switch. `stop` (the default): the work stops and says so. `extra-usage`: Claude Code keeps being run as the account,
-- which uses the account's own extra usage if the person turned it on in Claude Code. `api`: the work continues on this
-- app's own agent, billed to the project's API pools and model chain. Never another Claude account (no pooling).
alter table ai_claude_session_engines add column when_out text not null default 'stop'
  check (when_out in ('stop', 'extra-usage', 'api'));
