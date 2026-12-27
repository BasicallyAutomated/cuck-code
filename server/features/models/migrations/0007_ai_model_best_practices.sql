-- Best-practice notes per model (2026-12-13, ../best-practices.ts): how an agent should use a model for a worker,
-- kept beside the ladder. One row per organisation holding its notes; no row, the shipped notes apply.
create table ai_model_best_practices (
  org_id uuid primary key references orgs (id) on delete cascade,
  notes jsonb not null,
  updated_at timestamptz not null
);
