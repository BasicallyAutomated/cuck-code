-- The app default Claude account (A4e.5; design § AI accounts › Claude Code accounts; 2026-11-17). ONE row per person: the Claude account their Claude Code runs as in a project
-- that has no account of its own. Used ONLY when the person set it: no row means a project with no assignment is
-- refused, exactly as before; nothing is ever picked for them. A project's own assignment always wins over it.
-- Deleting the account deletes the row (cascade), so the default is cleared, never moved to another account.
create table ai_claude_defaults (
  org_id uuid not null references orgs (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  account_id uuid not null references ai_accounts (id) on delete cascade,
  updated_at timestamptz not null,
  primary key (org_id, user_id)
);
create index ai_claude_defaults_account on ai_claude_defaults (account_id);
