-- The MCP server's tables in local mode (SQLite, L.5): 0001's shape with the arrays as JSON (SQLite has none) and no
-- row-level security (one person: the local guard stands where the policies stand). Postgres has 0001 and records
-- this file without running it.
--
-- The one extra row is THIS APP's own connection: a client that presents the launch token (the desktop app's or
-- `cuck serve`'s LOCAL_TOKEN, which `cuck mcp` forwards over loopback) acts as the local person through it. It holds
-- no token of its own (no SHA-256 of anything equals its placeholder), is never listed in Settings and never
-- revoked; it exists so that what such a client files (an approval waiting to run, the audit's target) names a row.

create table mcp_connections (
  id uuid primary key,
  user_id uuid not null references users (id) on delete cascade,
  label text not null check (length(label) between 1 and 80),
  client text not null check (client in ('claude-code', 'claude-ai', 'other')),
  token_hash text not null unique,
  write_scopes jsonb not null default ('[]'),
  org_ids jsonb not null,
  project_ids jsonb not null default ('[]'),
  created_at timestamptz not null,
  last_used_at timestamptz,
  revoked_at timestamptz
);
create index mcp_connections_user on mcp_connections (user_id, created_at, id);

create table mcp_org_policies (
  org_id uuid primary key references orgs (id) on delete cascade,
  forbid_writes boolean not null,
  updated_by uuid references users (id) on delete set null,
  updated_at timestamptz not null
);

create table mcp_pending_writes (
  approval_id uuid primary key,
  connection_id uuid not null references mcp_connections (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  org_id uuid not null references orgs (id) on delete cascade,
  tool text not null,
  token_sealed text not null,
  created_at timestamptz not null,
  done_at timestamptz
);

insert into mcp_connections (id, user_id, label, client, token_hash, write_scopes, org_ids, project_ids, created_at)
  values ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000001', 'This app', 'other',
    'launch-token: no token of its own', '[]', '["00000000-0000-4000-8000-000000000002"]', '[]', now());
