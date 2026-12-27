-- The decision model that answers for the ladder router and for Auto's reviewer (2026-11-24): one row per
-- organisation and role. No row: the ordinary router / reviewer model answers, as before. `threshold` is the confidence
-- under which its answer is not used (0.5 to 0.99, default 0.8).
create table ai_decision_models (
  org_id uuid not null references orgs (id) on delete cascade,
  role text not null check (role in ('router', 'reviewer')),
  model_id text not null,
  threshold real not null default 0.8,
  updated_at timestamptz not null,
  primary key (org_id, role)
);
