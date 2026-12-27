-- The model the ladder router runs on (2026-11-24): one app-wide default per organisation (scope 'org', scope_id
-- '*') and an optional override per project. No row: the first Fast entry of the list answers, as before.
create table ai_router_models (
  org_id uuid not null references orgs (id) on delete cascade,
  scope text not null check (scope in ('org', 'project')),
  scope_id text not null,
  model_id text not null,
  updated_at timestamptz not null,
  primary key (org_id, scope, scope_id)
);
