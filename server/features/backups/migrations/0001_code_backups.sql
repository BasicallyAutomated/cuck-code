-- Project backups (A4b.7; DESIGN § Further ideas › Filling gaps 4): a nightly `git bundle` of every coding project.
--
-- The bundles themselves are files, in the storage root's own `backups` folder (<PROJECTS_ROOT>/backups/<projectId>/
-- <id>.bundle), beside the scope folders and outside them, so they never count toward an organisation's or a person's
-- storage limit. These tables hold what the files cannot say cheaply: each bundle's ref count, each project's last
-- outcome and restore check, each night's totals, and the retention setting.
--
-- Written only by the nightly job and the restore check (server/features/backups/service.ts, on the system handle).
-- People read their projects' rows through row-level security (the project's visibility); the settings and the
-- nights are a server admin's.
--
-- Both dialects (L.7): in local mode the bundles are written to the same folder on the person's own disk, and the
-- settings and the nights are that person's (the local guard stands where the policies stand). The bundle id's
-- pattern check and row-level security are Postgres's; the job writes only ids it made (../ids.ts).

create table code_backup_settings (
  id smallint primary key default 1 check (id = 1),
  retention_days integer not null default 30 check (retention_days between 1 and 3650),
  updated_by uuid references users (id) on delete set null,
  updated_at timestamptz not null
);

create table code_backup_runs (
  -- One row per night (UTC date): a job retried after a crash finishes that night's row instead of starting another.
  run_date date primary key,
  started_at timestamptz not null,
  finished_at timestamptz,
  projects integer not null default 0,
  ok integer not null default 0,
  failed integer not null default 0,
  skipped integer not null default 0
);

create table code_backup_projects (
  project_id uuid primary key references code_projects (id) on delete cascade,
  state text not null check (state in ('ok', 'failed', 'skipped')),
  last_run_at timestamptz not null,
  last_success_at timestamptz,
  detail text,
  restore_result text not null default 'not-run' check (restore_result in ('match', 'drifted', 'unreadable', 'not-run')),
  restore_checked_at timestamptz,
  restore_detail text
);

-- A bundle's row outlives its project (no foreign key): retention still finds and deletes a deleted project's files.
create table code_backup_bundles (
  project_id uuid not null,
  id text not null check (length(id) = 19),
  created_at timestamptz not null,
  size_bytes bigint not null,
  ref_count integer not null,
  primary key (project_id, id)
);
