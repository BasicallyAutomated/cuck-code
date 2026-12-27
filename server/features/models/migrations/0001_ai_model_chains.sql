-- An organisation's own chains (src/api/contract/models.ts). No row: the shipped default for the role applies.
-- Both dialects (local mode keeps them too); row-level security is Postgres's.
create table ai_model_chains (
  org_id uuid not null references orgs (id) on delete cascade,
  role text not null check (role in ('planner', 'coder', 'reviewer', 'extractor', 'summariser', 'embedder', 'vision', 'fast')),
  -- A feature key's own chain; '' for the role's.
  feature_key text not null default '',
  entries jsonb not null,
  updated_at timestamptz not null,
  primary key (org_id, role, feature_key)
);
