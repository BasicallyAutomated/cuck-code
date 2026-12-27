-- AI accounts (src/api/contract/accounts.ts; design § AI accounts): who pays for which work.
--
-- An account wraps ONE credential. The credential itself is NOT in this table: it is sealed (AES-256-GCM, the
-- account's reference as the AAD; server/core/secrets) in ai_account_secrets, which only the vault reads, so no list,
-- join or report can carry a key. A person's account is visible to that person alone (row-level security); an
-- organisation account to its members (the service narrows by the account's rules, DENY wins).
--
-- Both dialects (local mode keeps them too, with one person). SQLite takes the `text[]` / `uuid[]` columns as declared
-- types and stores the list as JSON text (its driver binds an array that way); ../repo.ts reads a list back the same on
-- both (`listOf`). Row-level security and its grants are Postgres's.

create table ai_accounts (
  id uuid primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  -- Null for an organisation's own account.
  owner_user_id uuid references users (id) on delete cascade,
  scope text not null check (scope in ('organization', 'person')),
  label text not null check (length(label) between 1 and 80),
  kind text not null default 'api-key' check (kind in ('api-key', 'claude-subscription')),
  vendor text not null check (vendor in ('anthropic', 'openai-compatible', 'fireworks', 'ollama', 'local')),
  base_url text,
  -- Catalogue model ids this account serves; empty: every model of its vendor.
  serves text[] not null default '{}',
  -- Stored status. 'limited' and 'over-budget' END by themselves at their time (the service reads the effective
  -- status with the clock), so nothing has to run to bring an account back.
  status text not null default 'active' check (status in ('active', 'limited', 'over-budget', 'revoked')),
  limited_until timestamptz,
  limited_reason text check (limited_reason in ('rate-limit', 'billing', 'budget', 'usage-limit')),
  -- The last limit it hit, kept after it ends (the usage meter shows it).
  last_limit_at timestamptz,
  last_limit_reason text check (last_limit_reason in ('rate-limit', 'billing', 'budget', 'usage-limit')),
  last_limit_until timestamptz,
  budget_limit numeric check (budget_limit >= 0),
  budget_window text check (budget_window in ('day', 'week', 'month')),
  created_at timestamptz not null,
  check ((scope = 'person') = (owner_user_id is not null)),
  check ((budget_limit is null) = (budget_window is null))
);
create index ai_accounts_org on ai_accounts (org_id, created_at, id);

create table ai_account_secrets (
  account_id uuid primary key references ai_accounts (id) on delete cascade,
  org_id uuid not null references orgs (id) on delete cascade,
  -- `v1.<iv>.<ciphertext+tag>` (server/core/secrets/seal.ts). Never selected by anything but the vault.
  sealed text not null,
  hint text not null default '',
  updated_at timestamptz not null
);

-- Who may use an account besides its owner (organisation accounts). DENY wins.
create table ai_account_rules (
  org_id uuid not null references orgs (id) on delete cascade,
  account_id uuid not null references ai_accounts (id) on delete cascade,
  subject text not null check (subject in ('person', 'role', 'everyone')),
  subject_id text not null default '',
  effect text not null check (effect in ('allow', 'deny')),
  primary key (account_id, subject, subject_id)
);

-- One pool per (level, owner): an ordered list of accounts and, optionally, the one other pool it may borrow from.
create table ai_pools (
  org_id uuid not null references orgs (id) on delete cascade,
  level text not null check (level in ('project', 'organization', 'person', 'server')),
  -- The project id or the person's id; '' for the organisation's and the server default's.
  owner_id text not null default '',
  account_ids uuid[] not null default '{}',
  borrow_level text check (borrow_level in ('project', 'organization', 'person', 'server')),
  borrow_owner_id text,
  updated_at timestamptz not null,
  primary key (org_id, level, owner_id),
  check ((borrow_level is null) = (borrow_owner_id is null))
);
