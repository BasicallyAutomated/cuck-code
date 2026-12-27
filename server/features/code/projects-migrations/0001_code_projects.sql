-- Coding projects in three scopes (A1.3; server/features/code/projects-repo.ts): the whole server, an organisation, or
-- one person. Both dialects run the tables; the row-level security is Postgres-only, and on SQLite (local mode, one
-- person) the services' scope predicate plus the local guard (server/features/auth/local.ts) stand in for it.

create table code_projects (
  id uuid primary key default (gen_random_uuid()),
  scope text not null check (scope in ('server', 'org', 'personal')),
  org_id uuid references orgs (id) on delete cascade,
  owner_id uuid references users (id) on delete cascade,
  created_by uuid references users (id) on delete set null,
  name text not null check (length(name) between 1 and 120),
  description text not null default '',
  permission_mode text not null default 'ask' check (permission_mode in ('ask', 'acceptEdits', 'plan', 'bypass')),
  -- CodeProjectSettings, only what was ever changed (the defaults fill the rest).
  settings jsonb not null default '{}',
  branch text,
  created_at timestamptz not null default (now()),
  updated_at timestamptz not null default (now()),
  last_opened_at timestamptz,
  -- Exactly the owner column its scope names, and no other.
  check (
    (scope = 'server' and org_id is null and owner_id is null)
    or (scope = 'org' and org_id is not null and owner_id is null)
    or (scope = 'personal' and owner_id is not null and org_id is null)
  )
);
create index code_projects_org on code_projects (org_id) where org_id is not null;
create index code_projects_owner on code_projects (owner_id) where owner_id is not null;

-- People added to a server-wide or organisation project, from any organisation (personal projects have none).
create table code_project_members (
  project_id uuid not null references code_projects (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  added_by uuid references users (id) on delete set null,
  added_at timestamptz not null default (now()),
  primary key (project_id, user_id)
);
create index code_project_members_user on code_project_members (user_id);
