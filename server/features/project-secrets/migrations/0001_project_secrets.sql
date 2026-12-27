-- Secrets by reference (A3.14; DESIGN § Additions 6): a project's secrets and its organisation's, in their own store.
--
-- A value is sealed (AES-256-GCM, a key of its own derived from CREDENTIAL_KEY or SERVER_SECRET, the row's id and
-- name as the AAD; server/core/secrets/seal.ts) into `sealed`, which only server/features/project-secrets/service.ts
-- selects, and only to hand the value to a command at the runner's exec boundary. Every read the API answers is the
-- name and its metadata. No hint and no length are kept: either would tell something about the value.
--
-- Scope:
--   'project'  a project's own (project_id set; org_id is the project's organisation, null for a personal or a
--              server project)
--   'org'      the organisation's, given to every organisation project (project_id null); a project secret of the
--              same name replaces it for that project
-- Row-level security keeps a project's rows to the people who can see the project and an organisation's to its
-- members; the service then narrows by the project's rights (A1.4's roles): see ./rights.ts.
--
-- Both dialects (L.7): local mode keeps a project's secrets too, sealed under the app secret's `project-secrets` key
-- (server/core/secrets/app-keys.ts), so they open after a relaunch. The name's pattern check and row-level security are
-- Postgres's; on SQLite the service's own name check (../service.ts › checkName) is the only one, and the local guard
-- stands where the policies stand.

create table project_secrets (
  id uuid primary key default (gen_random_uuid()),
  scope text not null check (scope in ('project', 'org')),
  project_id uuid references code_projects (id) on delete cascade,
  org_id uuid references orgs (id) on delete cascade,
  -- The environment variable it is delivered as. `CC_` names are the sandbox's own (its stdin, its pid file): the
  -- pattern is checked below (Postgres) and by the service (both).
  name text not null check (length(name) between 1 and 128),
  description text not null default '' check (length(description) <= 200),
  -- `v1.<iv>.<ciphertext+tag>`. Never selected by anything but the service's delivery path.
  sealed text not null,
  source text not null default 'manual' check (source in ('manual', 'import')),
  created_by uuid references users (id) on delete set null,
  updated_by uuid references users (id) on delete set null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  last_used_at timestamptz,
  check ((scope = 'project') = (project_id is not null)),
  check (scope = 'project' or org_id is not null)
);
create unique index project_secrets_project_name on project_secrets (project_id, name) where scope = 'project';
create unique index project_secrets_org_name on project_secrets (org_id, name) where scope = 'org';
