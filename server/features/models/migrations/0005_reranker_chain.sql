-- The Reranker job (2026-11-25): knowledge's reranker is chosen in Lab › Models like the Embedder, so a chain row may
-- name the role `reranker`. SQLite cannot change a check constraint, so ai_model_chains is rebuilt with the wider role
-- check (rows and columns as before).
create table ai_model_chains_next (
  org_id uuid not null references orgs (id) on delete cascade,
  role text not null
    check (role in ('planner', 'coder', 'reviewer', 'extractor', 'summariser', 'embedder', 'reranker', 'vision', 'fast')),
  feature_key text not null default '',
  entries jsonb not null,
  updated_at timestamptz not null,
  primary key (org_id, role, feature_key)
);
insert into ai_model_chains_next select org_id, role, feature_key, entries, updated_at from ai_model_chains;
drop table ai_model_chains;
alter table ai_model_chains_next rename to ai_model_chains;
