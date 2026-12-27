-- Per-project harnesses (A4g.4; server/features/harnesses, mounted by the workflows module): the agent's whole
-- operating setup for one kind of work (instructions and roles, tools and tiers, its default mode and ceiling,
-- hooks, verifier steps, loop policy, budget and the definition of done). Named and versioned per project like
-- workflows; every version has a note.
--
-- A version is `active` (a person saved or accepted it: tasks may pick it), `proposed` (an agent proposed it: no
-- task may pick it until a person accepts it), `rejected` (a person turned the proposal down, with why) or
-- `superseded` (a later active version replaced it). The newest ACTIVE version of a name is the one tasks get.

create table code_harnesses (
  id uuid primary key default (gen_random_uuid()),
  project_id uuid not null references code_projects (id) on delete cascade,
  name text not null check (length(name) between 1 and 64),
  version integer not null check (version >= 1),
  spec jsonb not null,
  status text not null check (status in ('active', 'proposed', 'rejected', 'superseded')),
  note text not null,
  proposed_by_agent boolean not null default false,
  proposed_session_id text,
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default (now()),
  decided_by uuid references users (id) on delete set null,
  decided_at timestamptz,
  decision_note text,
  unique (project_id, name, version)
);
create index code_harnesses_project on code_harnesses (project_id, name, version);
