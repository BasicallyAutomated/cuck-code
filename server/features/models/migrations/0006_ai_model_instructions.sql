-- Extra instructions for one model (2026-11-26, e.g. telling a small local model to do only what it is told; ../instructions.ts): added to the
-- system prompt of every turn that model answers, after the app's own instructions. One row per organisation and
-- model; no row, nothing added.
create table ai_model_instructions (
  org_id uuid not null references orgs (id) on delete cascade,
  model_id text not null check (length(model_id) between 1 and 200),
  instructions text not null check (length(instructions) between 1 and 4000),
  updated_at timestamptz not null,
  primary key (org_id, model_id)
);
