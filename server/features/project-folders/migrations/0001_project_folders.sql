-- Project folders (A1.21–A1.23; server/features/project-folders): each project's folder settings, the writes its
-- sessions made (or tried to make) outside it, who may write outside, and the stray files sessions left outside
-- every project folder. Both dialects (local mode keeps them too). No foreign key to the sessions: local mode has no
-- sessions table, and a log row outlives the session it names.
--
-- The project's folder itself is NOT stored: it is `<projects root>/<scope>/<owner>/<project>` by id
-- (server/features/storage/root.ts), so every existing project keeps the path it has. A row here holds only what a
-- project changes from the defaults. Every existing project gets its row below (the migration for existing projects).

create table project_folder_settings (
  project_id uuid primary key references code_projects (id) on delete cascade,
  -- How long a session's scratch folder may outlive its session before the sweep removes it.
  scratch_retention_days integer not null default 7 check (scratch_retention_days between 1 and 365),
  updated_at timestamptz not null default (now())
);

insert into project_folder_settings (project_id) select id from code_projects;

-- People who may write outside the project folder from this project's sessions (still with a stated reason, each
-- write shown and logged). Nobody by default.
create table project_folder_outside_writers (
  project_id uuid not null references code_projects (id) on delete cascade,
  user_id uuid not null,
  granted_by uuid,
  granted_at timestamptz not null default (now()),
  primary key (project_id, user_id)
);

-- Every write outside the project folder, allowed or refused, with its path and the reason the session gave.
create table project_folder_writes (
  id uuid primary key default (gen_random_uuid()),
  project_id uuid not null references code_projects (id) on delete cascade,
  session_id uuid not null,
  user_id uuid not null,
  tool text not null check (length(tool) between 1 and 40),
  path text not null check (length(path) between 1 and 4096),
  reason text check (reason is null or length(reason) between 1 and 400),
  outcome text not null check (outcome in ('written', 'failed', 'refused_no_permission', 'refused_no_reason')),
  at timestamptz not null
);
create index project_folder_writes_project on project_folder_writes (project_id, at);
create index project_folder_writes_session on project_folder_writes (session_id, at);

-- Files a session left outside every project folder (seen in a watched folder, or written there with a reason),
-- until a person moves them into a project or deletes them. `machine` is where the file is: `hub` (this server's own
-- disk, where move and delete act) or a machine id.
create table project_folder_strays (
  id uuid primary key default (gen_random_uuid()),
  project_id uuid not null references code_projects (id) on delete cascade,
  session_id uuid not null,
  user_id uuid not null,
  machine text not null default 'hub',
  path text not null check (length(path) between 1 and 4096),
  via text not null check (via in ('watch', 'declared')),
  reason text,
  size_bytes bigint not null default 0,
  seen_at timestamptz not null,
  resolution text check (resolution is null or resolution in ('moved', 'deleted', 'gone')),
  resolved_to text,
  resolved_at timestamptz,
  unique (session_id, machine, path)
);
create index project_folder_strays_project on project_folder_strays (project_id, seen_at);
