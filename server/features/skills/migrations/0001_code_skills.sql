-- Skills (A5.1; DESIGN § Additions 9 "Skills", § Claude Code parity): reusable procedures in the Agent Skills format
-- (a name, a description the agent chooses by, Markdown instructions), at three levels:
--
--   'project'   a code project's own (project_id set); written by whoever manages the project
--   'org'       an organisation's (org_id set), offered in every project of that organisation; written with
--               `org.manage`
--   'personal'  a person's own (owner_id set), offered in every project they work in; only they see it
--
-- Row-level security keeps each level to the people who may see it: a project's rows to whoever can see the project,
-- an organisation's to its current members, a person's to that person. Another organisation's skills are not
-- readable at all; the service then narrows writes by the rights above (./rights.ts).

create table code_skills (
  id uuid primary key default (gen_random_uuid()),
  level text not null check (level in ('project', 'org', 'personal')),
  project_id uuid references code_projects (id) on delete cascade,
  org_id uuid references orgs (id) on delete cascade,
  owner_id uuid references users (id) on delete cascade,
  name text not null check (length(name) <= 64),
  description text not null check (length(description) between 1 and 1024),
  body text not null check (length(body) between 1 and 65536),
  argument_hint text check (argument_hint is null or length(argument_hint) <= 120),
  allowed_tools jsonb not null default '[]',
  disable_model_invocation boolean not null default false,
  user_invocable boolean not null default true,
  -- Bumped on every save of the same (level, owner, name).
  version integer not null default 1 check (version >= 1),
  source text not null default 'manual' check (source in ('manual', 'import')),
  created_by uuid references users (id) on delete set null,
  updated_by uuid references users (id) on delete set null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  check ((level = 'project') = (project_id is not null)),
  check ((level = 'org') = (org_id is not null)),
  check ((level = 'personal') = (owner_id is not null)),
  check (not (disable_model_invocation and not user_invocable))
);
create unique index code_skills_project_name on code_skills (project_id, name) where level = 'project';
create unique index code_skills_org_name on code_skills (org_id, name) where level = 'org';
create unique index code_skills_personal_name on code_skills (owner_id, name) where level = 'personal';
