-- The Claude account a person picked for one chat's Claude Code turns (2026-11-29; src/api/contract/code.ts ›
-- CodeSession.claudeAccountId, ../claude-account-pick.ts). An ai_accounts id, checked when it is set and again at every
-- turn (no foreign key: the sessions module runs without the accounts module); null: the project's account.
alter table agent_sessions add column claude_account_id text check (claude_account_id is null or length(claude_account_id) between 1 and 100);
