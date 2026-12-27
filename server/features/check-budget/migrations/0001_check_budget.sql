-- The check budget (A2b.16; server/features/check-budget; DESIGN § Harness ideas, § The supervisor, § Choosing the
-- model): every extra AI check is a switch with its measured cost, under presets per project, session and workflow.
--
--   check_budget_levels     what one level says: a preset and/or single switches. One row per (scope, scope id):
--                           a project's row has its project id as the scope id, a session's its session id, a
--                           workflow's its workflow id; every row names the project it belongs to
--   check_budget_plans      the planner's plan for one task (session × task): which checks run and why, the line the
--                           crew card shows. Re-planning a task replaces its row
--   check_budget_runs       one row per check that RAN: did it catch something, was it required. The switch-off
--                           suggestions are counted from these; spend comes from the ledger (ai_ledger), never here
--   check_budget_decisions  a person's answer to a switch-off suggestion (accepted: the project's switch went off;
--                           dismissed: not suggested again). Nothing is ever switched off without one
--
-- All are the organisation's (row-level security on org_id).

create table check_budget_levels (
  org_id uuid not null references orgs (id) on delete cascade,
  project_id uuid not null,
  scope text not null check (scope in ('project', 'session', 'workflow')),
  scope_id text not null,
  preset text check (preset in ('full', 'balanced', 'conservative')),
  switches jsonb not null default '{}',
  updated_by uuid references users (id) on delete set null,
  updated_at timestamptz not null,
  primary key (org_id, scope, scope_id)
);
create index check_budget_levels_project on check_budget_levels (org_id, project_id);

create table check_budget_plans (
  org_id uuid not null references orgs (id) on delete cascade,
  project_id uuid not null,
  session_id text not null,
  task_id text not null,
  subagent_id text,
  plan jsonb not null,
  summary text not null,
  created_at timestamptz not null,
  primary key (org_id, session_id, task_id)
);
create index check_budget_plans_session on check_budget_plans (org_id, session_id, created_at desc);

create table check_budget_runs (
  id uuid primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  project_id uuid not null,
  kind text not null check (
    kind in ('reviewer', 'verifierDepth', 'mutation', 'ladderReview', 'planCritic', 'research', 'supervisor')
  ),
  session_id text,
  task_id text,
  caught boolean not null,
  required boolean not null,
  at timestamptz not null
);
create index check_budget_runs_project on check_budget_runs (org_id, project_id, kind, at desc);

create table check_budget_decisions (
  org_id uuid not null references orgs (id) on delete cascade,
  project_id uuid not null,
  kind text not null,
  decision text not null check (decision in ('accepted', 'dismissed')),
  runs integer not null,
  decided_by uuid references users (id) on delete set null,
  decided_at timestamptz not null,
  primary key (org_id, project_id, kind)
);
