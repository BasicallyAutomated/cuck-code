-- Databases and deployments linked to projects (backlog database-viewer-and-project-db-linking, 2026-12-08).
-- Both are an organisation's resources, linked many-to-many: a database serves several projects, a project links
-- several databases; the same for deployments. Each carries free-text notes (its quirks and procedures) that a linked
-- project's chats are told at their start.
--
-- No secret is stored here: a PostgreSQL database names a CREDENTIAL (server/features/credentials, sealed there) of the
-- person who set it, by name (`credential_name`, `credential_owner`), opened only for the one read or approved write.
-- A SQLite database is a file on this engine's machine (`file_path`); a PostgreSQL one is reached through a paired
-- machine (`machine_id`) where `psql` runs. A deployment is one of the deploy desk's targets (server/features/deploys:
-- the app settings' `targets[].id`), never a second model of it: `target_id` names it.
--
-- One dialect: the app's own SQLite database; written in the shared subset.

create table linked_databases (
  id uuid primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  name text not null check (length(name) between 1 and 80),
  engine text not null check (engine in ('sqlite', 'postgres')),
  file_path text check (file_path is null or length(file_path) between 2 and 1024),
  machine_id text references machines (id) on delete set null,
  -- The folder on that machine the command runs in (one of its worker's --root folders).
  machine_folder text check (machine_folder is null or length(machine_folder) between 1 and 1024),
  credential_name text check (credential_name is null or length(credential_name) between 2 and 64),
  credential_owner uuid references users (id) on delete set null,
  notes text not null default '' check (length(notes) <= 8000),
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  check ((engine = 'sqlite') = (file_path is not null)),
  check ((engine = 'postgres') = (credential_name is not null)),
  check ((engine = 'postgres') = (machine_folder is not null))
);
create unique index linked_databases_org_name on linked_databases (org_id, name);

create table project_databases (
  project_id uuid not null references code_projects (id) on delete cascade,
  database_id uuid not null references linked_databases (id) on delete cascade,
  linked_by uuid references users (id) on delete set null,
  linked_at timestamptz not null,
  primary key (project_id, database_id)
);
create index project_databases_database on project_databases (database_id);

create table linked_deployments (
  id uuid primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  target_id text not null check (length(target_id) between 2 and 40),
  url text check (url is null or length(url) between 8 and 1024),
  notes text not null default '' check (length(notes) <= 8000),
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null,
  updated_at timestamptz not null
);
create unique index linked_deployments_org_target on linked_deployments (org_id, target_id);

create table project_deployments (
  project_id uuid not null references code_projects (id) on delete cascade,
  deployment_id uuid not null references linked_deployments (id) on delete cascade,
  linked_by uuid references users (id) on delete set null,
  linked_at timestamptz not null,
  primary key (project_id, deployment_id)
);
create index project_deployments_deployment on project_deployments (deployment_id);
