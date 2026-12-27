-- The AI cost ledger (src/api/contract/ledger.ts): one row per model call, with the account that paid and WHY (the
-- pool, the position in it, whether it was borrowed) and every hop the call made. Rows hold ids, counts and short
-- machine reasons: no prompt, no answer, no key. A model with no known price records cost null and a `cost_gap`
-- naming it: never a zero. The account link is `on delete set null` so a deleted account keeps its history (the
-- label is copied onto the row). Both dialects (local mode keeps them too); row-level security is Postgres's.

create table ai_ledger (
  id uuid primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  project_id text,
  account_id uuid references ai_accounts (id) on delete set null,
  account_label text,
  model_id text,
  role text,
  tier text check (tier in ('fast', 'standard', 'strong', 'frontier')),
  feature text,
  outcome text not null check (outcome in ('ok', 'failed', 'parked')),
  input_tokens integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  cost_usd numeric,
  cost_gap text,
  pool_level text check (pool_level in ('project', 'organization', 'person', 'server')),
  pool_owner_id text,
  pool_position integer,
  borrowed boolean not null default false,
  hops jsonb not null default '[]',
  created_at timestamptz not null,
  check (cost_usd is not null or cost_gap is not null or outcome <> 'ok')
);
create index ai_ledger_org on ai_ledger (org_id, created_at desc, id);
create index ai_ledger_account on ai_ledger (account_id, created_at desc);
create index ai_ledger_project on ai_ledger (org_id, project_id, created_at desc);
