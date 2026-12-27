-- Evaluations and learned routing (A4b.10; DESIGN § Further ideas › Filling gaps 9, § Long-horizon › Additions 10).
--
--   eval_runs        one run of the standard suite for one model of an organisation: why it ran (a chain, the ladder,
--                    the catalogue, a person), its score and the trusted score it was compared with, and its verdict
--   eval_results     each task's pass or fail in a run (the check's own words, never the model's answer)
--   eval_models      each model's standing in the organisation: trusted, or held (scored below the trusted one; not
--                    routed until a person accepts it), with where it sat in the chains and the ladder when it last ran
--   routing_outcomes what became of a task's work (a verifier passed or failed, a person accepted or undid it), with
--                    the model, the ladder entry and the task kind; the ledger's rows for the same session give its cost
--
-- Written only by server/features/evaluations; read in the person's tenant (row-level security by organisation).
create table eval_runs (
  id uuid primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  model_id text not null,
  suite_version text not null,
  trigger text not null check (trigger in ('chain-changed', 'ladder-changed', 'catalogue-changed', 'new-model', 'manual')),
  state text not null check (state in ('running', 'done', 'failed')),
  passed integer not null default 0 check (passed >= 0),
  total integer not null default 0 check (total >= 0),
  score numeric,
  -- The trusted score it was held to (null: no trusted model in its tier yet; the suite's floor applied).
  baseline numeric,
  verdict text check (verdict in ('trusted', 'held')),
  requested_by uuid references users (id) on delete set null,
  started_at timestamptz not null,
  finished_at timestamptz,
  error text
);
create index eval_runs_org on eval_runs (org_id, started_at desc, id);
create index eval_runs_model on eval_runs (org_id, model_id, started_at desc);

create table eval_results (
  run_id uuid not null references eval_runs (id) on delete cascade,
  org_id uuid not null references orgs (id) on delete cascade,
  task_id text not null,
  task_kind text not null,
  passed boolean not null,
  detail text not null,
  primary key (run_id, task_id)
);

create table eval_models (
  org_id uuid not null references orgs (id) on delete cascade,
  model_id text not null,
  status text not null check (status in ('trusted', 'held')),
  score numeric not null,
  baseline numeric,
  suite_version text not null,
  -- Where it sat when it last ran (its chain positions and ladder entries): a change re-runs the suite.
  placement text not null,
  run_id uuid references eval_runs (id) on delete set null,
  -- Who accepted a held model (null: the suite trusted it by itself).
  accepted_by uuid references users (id) on delete set null,
  updated_at timestamptz not null,
  primary key (org_id, model_id)
);

create table routing_outcomes (
  id uuid primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  task_id text not null,
  session_id text,
  model_id text not null,
  entry_id text,
  task_kind text not null,
  outcome text not null check (outcome in ('verifier-passed', 'verifier-failed', 'accepted', 'undone')),
  created_at timestamptz not null
);
create index routing_outcomes_org on routing_outcomes (org_id, created_at desc);
