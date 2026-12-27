-- The workflow library (A4g.11), chained workflows and placement policies (A4g.12) and checking kits (A4g.5).
--
--  * Every version now carries HOW IT WORKS (`how`: what it does, the steps it names, what it fans out over, what it
--    waits on, what it changes and which machines it uses), the FLAGS the runner found checking that description
--    against the script, the CHAIN it declares (the workflows it calls, the outputs it publishes, the other
--    workflows' outputs it waits on) and the PLACEMENT policy it refers to by name. A version's note (what changed
--    and why, in plain words) is required for every new version (the service refuses a save without one).
--  * A workflow made by FORKING another (a library entry or another project's version) records its parent
--    (`forked_from`): its name, version and script digest, so the fork shows where it came from and the difference.
--  * OUTPUTS are what `output()` published, one row each; publishing one starts every workflow of the project whose
--    latest version waits on it (no polling: the publish is the start).
--  * PLACEMENT POLICIES are per project, named and versioned like workflows (an edit is a new version with a note).
--  * KITS are kept per workflow, versioned: the files, the subject, the check and the planted mutants, and the
--    mutation-testing proof that decided whether the kit is `proven` (a refused kit is kept too, with why).

alter table code_workflow_versions add column how jsonb not null default '{}';
alter table code_workflow_versions add column flags jsonb not null default '[]';
alter table code_workflow_versions add column chain jsonb not null default '{}';
alter table code_workflow_versions add column placement text;

alter table code_workflows add column forked_from jsonb;

-- A library entry keeps the promoted version's description, chain and placement, so a fork of it has them too.
alter table code_workflow_library add column how jsonb not null default '{}';
alter table code_workflow_library add column chain jsonb not null default '{}';
alter table code_workflow_library add column placement text;

alter table code_workflow_runs add column trigger_output_id uuid;

create table code_workflow_outputs (
  id uuid primary key default (gen_random_uuid()),
  workflow_id uuid not null references code_workflows (id) on delete cascade,
  run_id uuid not null,
  name text not null check (length(name) between 1 and 64),
  value jsonb not null,
  published_at timestamptz not null default (now())
);
create index code_workflow_outputs_workflow on code_workflow_outputs (workflow_id, name, published_at);

create table code_placement_policies (
  project_id uuid not null references code_projects (id) on delete cascade,
  name text not null check (length(name) between 1 and 64),
  version integer not null check (version >= 1),
  rules jsonb not null,
  fallback text,
  note text not null,
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default (now()),
  primary key (project_id, name, version)
);

create table code_workflow_kits (
  workflow_id uuid not null references code_workflows (id) on delete cascade,
  version integer not null check (version >= 1),
  kit jsonb not null,
  sha text not null check (length(sha) = 64),
  status text not null check (status in ('proven', 'refused')),
  proof jsonb not null,
  note text not null,
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default (now()),
  primary key (workflow_id, version)
);
