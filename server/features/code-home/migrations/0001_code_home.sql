-- The Code tab's home (2026-11-29; src/api/contract/code-home.ts). Each person's own: their folders of projects (a "folder" in
-- the UI, never a project's folder on disk), which folder each project is in for them (one level, at most one folder
-- per project; none: the top level), and their pins of projects and folders. A session's pin stays on the session
-- (sessions/0012_session_pin.sql). A project's placement and pin go with the project; a folder's projects go back to the
-- top level with the folder.
create table code_project_groups (
  id uuid primary key default (gen_random_uuid()),
  user_id uuid not null references users (id) on delete cascade,
  org_id uuid references orgs (id) on delete cascade,
  name text not null check (length(name) between 1 and 80),
  -- `name_key` is the name compared without case (code-home.ts › codeProjectGroupNameKey): unique for the person.
  name_key text not null,
  pinned_at timestamptz,
  created_at timestamptz not null default (now()),
  updated_at timestamptz not null default (now()),
  unique (user_id, name_key)
);

create table code_project_group_items (
  user_id uuid not null references users (id) on delete cascade,
  project_id uuid not null references code_projects (id) on delete cascade,
  group_id uuid not null references code_project_groups (id) on delete cascade,
  added_at timestamptz not null default (now()),
  primary key (user_id, project_id)
);
create index code_project_group_items_group on code_project_group_items (group_id);

create table code_project_pins (
  user_id uuid not null references users (id) on delete cascade,
  project_id uuid not null references code_projects (id) on delete cascade,
  pinned_at timestamptz not null,
  primary key (user_id, project_id)
);
