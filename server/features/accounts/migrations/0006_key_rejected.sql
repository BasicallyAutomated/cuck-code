-- A key the vendor refused (HTTP 401, or a 403 saying the key is invalid) marks its account limited with the reason
-- 'key-rejected', so billing falls over to the next account or model and the accounts page says "replace this key".
-- SQLite cannot change a check constraint, so ai_accounts is rebuilt with the wider reason checks (rows, columns and
-- the index as before; the tables that refer to it by name hold again once the new table takes the name, as in
-- attention/0003_local_canary_kind.sql).
create table ai_accounts_next (
  id uuid primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  owner_user_id uuid references users (id) on delete cascade,
  scope text not null check (scope in ('organization', 'person')),
  label text not null check (length(label) between 1 and 80),
  kind text not null default 'api-key' check (kind in ('api-key', 'claude-subscription')),
  vendor text not null check (vendor in ('anthropic', 'openai-compatible', 'fireworks', 'ollama', 'local')),
  base_url text,
  serves text[] not null default '{}',
  status text not null default 'active' check (status in ('active', 'limited', 'over-budget', 'revoked')),
  limited_until timestamptz,
  limited_reason text check (limited_reason in ('rate-limit', 'billing', 'budget', 'usage-limit', 'key-rejected')),
  last_limit_at timestamptz,
  last_limit_reason text
    check (last_limit_reason in ('rate-limit', 'billing', 'budget', 'usage-limit', 'key-rejected')),
  last_limit_until timestamptz,
  budget_limit numeric check (budget_limit >= 0),
  budget_window text check (budget_window in ('day', 'week', 'month')),
  created_at timestamptz not null,
  check ((scope = 'person') = (owner_user_id is not null)),
  check ((budget_limit is null) = (budget_window is null))
);
insert into ai_accounts_next
  select id, org_id, owner_user_id, scope, label, kind, vendor, base_url, serves, status, limited_until,
    limited_reason, last_limit_at, last_limit_reason, last_limit_until, budget_limit, budget_window, created_at
  from ai_accounts;
drop table ai_accounts;
alter table ai_accounts_next rename to ai_accounts;
create index ai_accounts_org on ai_accounts (org_id, created_at, id);
