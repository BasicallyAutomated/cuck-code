-- Workflows (A4g.1–A4g.3; DESIGN § Loops, custom harnesses and agent-designed workflows): a script saved per coding
-- project by name, every changed save a new VERSION, promotable to the organisation's or the server's LIBRARY, run
-- by the server pass by pass in the project's sandbox (server/features/workflows/run.ts).
--
-- The step CACHE holds each completed agent step and answered question under a key made of what it was asked
-- (packages/agent-runtime/src/workflows/cache.ts), so an edited workflow re-runs only what changed. RUNS keep each
-- run's steps and loops for history; QUESTIONS are the askHuman() steps waiting for a person.
--
-- Row-level security: a project's rows follow the project's visibility (app_code_project_visible); an organisation's
-- library rows its members, the server's library everybody signed in. Who may save, run or promote is the service's
-- (RBAC); the policies are tenant isolation.

create table code_workflows (
  id uuid primary key default (gen_random_uuid()),
  project_id uuid not null references code_projects (id) on delete cascade,
  name text not null check (length(name) between 1 and 64),
  description text not null default '',
  latest_version integer not null default 1,
  created_at timestamptz not null default (now()),
  updated_at timestamptz not null default (now()),
  unique (project_id, name)
);

create table code_workflow_versions (
  workflow_id uuid not null references code_workflows (id) on delete cascade,
  version integer not null check (version >= 1),
  source text not null,
  sha text not null check (length(sha) = 64),
  note text not null default '',
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default (now()),
  primary key (workflow_id, version)
);

create table code_workflow_library (
  id uuid primary key default (gen_random_uuid()),
  scope text not null check (scope in ('org', 'hub')),
  org_id uuid references orgs (id) on delete cascade,
  name text not null check (length(name) between 1 and 64),
  description text not null default '',
  version integer not null,
  source text not null,
  sha text not null check (length(sha) = 64),
  from_project_id uuid references code_projects (id) on delete set null,
  from_workflow_id uuid references code_workflows (id) on delete set null,
  promoted_by uuid references users (id) on delete set null,
  promoted_at timestamptz not null default (now()),
  check ((scope = 'org' and org_id is not null) or (scope = 'hub' and org_id is null))
);
create unique index code_workflow_library_org_name on code_workflow_library (org_id, name) where scope = 'org';
create unique index code_workflow_library_hub_name on code_workflow_library (name) where scope = 'hub';

create table code_workflow_step_cache (
  workflow_id uuid not null references code_workflows (id) on delete cascade,
  cache_key text not null check (length(cache_key) = 64),
  result jsonb not null,
  created_at timestamptz not null default (now()),
  primary key (workflow_id, cache_key)
);

create table code_workflow_runs (
  id uuid primary key default (gen_random_uuid()),
  workflow_id uuid not null references code_workflows (id) on delete cascade,
  version integer not null,
  status text not null check (status in ('done', 'failed', 'refused', 'waiting')),
  detail jsonb not null,
  started_by uuid references users (id) on delete set null,
  started_at timestamptz not null,
  finished_at timestamptz not null
);
create index code_workflow_runs_workflow on code_workflow_runs (workflow_id, started_at);

create table code_workflow_questions (
  workflow_id uuid not null references code_workflows (id) on delete cascade,
  step_key text not null,
  question text not null,
  choices jsonb not null,
  answer text,
  answered_by uuid references users (id) on delete set null,
  created_at timestamptz not null default (now()),
  primary key (workflow_id, step_key)
);
