-- The API account a person picked for one platform's calls in one chat (2026-12-09; src/api/contract/
-- code.ts › GetCodeSessionAccountPicksResult, ../account-picks.ts). Per harness: this app's agent (`cuck-code`) runs
-- that platform's models on it; OpenCode runs on the picked accounts only. An ai_accounts id, checked when it is set
-- and again at every call (no foreign key: the sessions module runs without the accounts module). No row: no pick.
create table agent_session_account_picks (
  session_id uuid not null references agent_sessions (id) on delete cascade,
  harness text not null check (harness in ('cuck-code', 'opencode')),
  vendor text not null check (length(vendor) between 1 and 40),
  account_id text not null check (length(account_id) between 1 and 100),
  primary key (session_id, harness, vendor)
);
