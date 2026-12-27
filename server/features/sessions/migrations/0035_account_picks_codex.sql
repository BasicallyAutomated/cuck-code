-- Codex picks an API account too (backlog `account-picks-follow-fork-and-codex`): the harness check of 0024 names two
-- harnesses and neither SQLite nor Postgres changes a check in place portably, so this leaf table (nothing refers to
-- it) is rebuilt with three, its rows copied.
create table agent_session_account_picks_new (
  session_id uuid not null references agent_sessions (id) on delete cascade,
  harness text not null check (harness in ('cuck-code', 'opencode', 'codex')),
  vendor text not null check (length(vendor) between 1 and 40),
  account_id text not null check (length(account_id) between 1 and 100),
  primary key (session_id, harness, vendor)
);
insert into agent_session_account_picks_new (session_id, harness, vendor, account_id)
  select session_id, harness, vendor, account_id from agent_session_account_picks;
drop table agent_session_account_picks;
alter table agent_session_account_picks_new rename to agent_session_account_picks;
