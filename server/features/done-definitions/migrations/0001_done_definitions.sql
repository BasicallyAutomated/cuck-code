-- A project's definition of done (A2b.3, A2b.4; DESIGN § Long-horizon › Additions 3, § Project initialization).
--
-- Every save is a new version (the verifier reads the newest at each check, so a change made mid-task applies at
-- the next one); `/init`'s draft waits in its own table until a person accepts or drops it; the verifier's verdicts
-- are kept per task so the Code tab shows why a task came back.
--
-- Written only by server/features/done-definitions/service.ts on the system handle, after its own access decision
-- (the project's "may work in it"). People read their projects' rows through row-level security (the project's
-- visibility, the same predicate the projects themselves use).

create table code_done_definitions (
  project_id uuid not null references code_projects (id) on delete cascade,
  version integer not null check (version > 0),
  checks jsonb not null,
  required jsonb not null,
  mutation jsonb not null,
  source text not null check (source in ('person', 'prover')),
  updated_by uuid references users (id) on delete set null,
  updated_at timestamptz not null,
  primary key (project_id, version)
);

create table code_done_proposals (
  project_id uuid primary key references code_projects (id) on delete cascade,
  checks jsonb not null,
  required jsonb not null,
  mutation jsonb not null,
  unproven jsonb not null,
  proposed_by uuid references users (id) on delete set null,
  proposed_at timestamptz not null
);

create table code_done_verdicts (
  id uuid primary key,
  project_id uuid not null references code_projects (id) on delete cascade,
  task_id text not null,
  session_id text,
  definition_version integer,
  results jsonb not null,
  mutation jsonb,
  agrees boolean not null,
  at timestamptz not null
);
create index code_done_verdicts_recent on code_done_verdicts (project_id, at desc);
