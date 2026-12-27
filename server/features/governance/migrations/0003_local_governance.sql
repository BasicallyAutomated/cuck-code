-- Governance in local mode (SQLite; docs/architecture/local-mode.md § Storage): the two tables whose Postgres shape
-- SQLite does not run. `ai_policies` keeps its vendor and model lists as JSON arrays (Postgres: text[]); `data_trail`
-- is created with 0002's surface list (SQLite cannot drop and re-add a check). Postgres records this file and runs
-- nothing of it. There is no row-level security here: local mode has one person, and the services' scope predicates
-- decide (server/features/auth/local.ts).
create table ai_policies (
  org_id uuid primary key references orgs (id) on delete cascade,
  allowed_vendors jsonb,
  allowed_models jsonb,
  max_tier text check (max_tier in ('fast', 'standard', 'strong', 'frontier')),
  monthly_usd_ceiling numeric check (monthly_usd_ceiling >= 0),
  updated_by uuid references users (id) on delete set null,
  updated_at timestamptz not null
);

create table data_trail (
  id uuid primary key default (gen_random_uuid()),
  org_id uuid,
  user_id uuid,
  project_id uuid,
  surface text not null check (surface in ('session', 'subagent', 'task', 'reviewer', 'automation', 'memory',
    'preview', 'mcp-bridge', 'sandbox', 'engine', 'git', 'supervisor', 'run')),
  surface_id text,
  session_id text,
  destination_kind text not null check (destination_kind in ('ai-vendor', 'web-search', 'web-page', 'git-remote',
    'package-registry', 'sandbox-egress', 'machine', 'claude-code', 'mcp-connector')),
  destination text not null,
  outcome text not null check (outcome in ('sent', 'blocked', 'failed')),
  detail text,
  bytes bigint,
  at timestamptz not null
);
create index data_trail_project on data_trail (project_id, at desc);
create index data_trail_org on data_trail (org_id, at desc);
create index data_trail_at on data_trail (at);
