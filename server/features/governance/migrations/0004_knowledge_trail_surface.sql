-- The project index's embedder and reranker write the data trail too (surface `knowledge`,
-- docs/architecture/knowledge-index.md). SQLite cannot change a check constraint, so the table is rebuilt with the
-- longer surface list and every row copied (nothing references data_trail, so no foreign key follows it).
create table data_trail_next (
  id uuid primary key default (gen_random_uuid()),
  org_id uuid,
  user_id uuid,
  project_id uuid,
  surface text not null check (surface in ('session', 'subagent', 'task', 'reviewer', 'automation', 'memory',
    'preview', 'mcp-bridge', 'sandbox', 'engine', 'git', 'supervisor', 'run', 'knowledge')),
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
insert into data_trail_next (id, org_id, user_id, project_id, surface, surface_id, session_id, destination_kind,
    destination, outcome, detail, bytes, at)
  select id, org_id, user_id, project_id, surface, surface_id, session_id, destination_kind, destination, outcome,
    detail, bytes, at
  from data_trail;
drop table data_trail;
alter table data_trail_next rename to data_trail;
create index data_trail_project on data_trail (project_id, at desc);
create index data_trail_org on data_trail (org_id, at desc);
create index data_trail_at on data_trail (at);
