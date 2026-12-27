-- The routing ladder (A2.39, src/api/contract/models.ts): an organisation's one ordered list of model + effort entries.
-- No row: the shipped list applies. Both dialects (local mode keeps them too); row-level security is Postgres's.
create table ai_model_ladders (
  org_id uuid primary key references orgs (id) on delete cascade,
  entries jsonb not null,
  updated_at timestamptz not null
);

-- A project's or a session's routing mode: on (the router assigns every subagent) or off (the agent picks). No row:
-- the session follows its project, and a project with no row is on.
create table ai_routing_modes (
  org_id uuid not null references orgs (id) on delete cascade,
  scope text not null check (scope in ('project', 'session')),
  scope_id text not null,
  mode text not null check (mode in ('on', 'off')),
  updated_at timestamptz not null,
  primary key (org_id, scope, scope_id)
);
