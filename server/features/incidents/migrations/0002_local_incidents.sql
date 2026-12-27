-- Incidents in local mode (SQLite, L.9): the same two tables as 0001 in the shape SQLite runs. Postgres has its own
-- (an identity column, a regex check, row-level security) and records this file without running it. One person reads
-- every incident here: the local guard stands where the policies stand.
create table code_incidents (
  id uuid primary key default (gen_random_uuid()),
  job_id uuid not null unique,
  project_id uuid references code_projects (id) on delete set null,
  target_id text not null,
  target_name text not null,
  source text not null check (source in ('health_gate', 'outside_alert')),
  severity text not null check (severity in ('info', 'warning', 'critical')),
  title text not null,
  detail text not null,
  status text not null check (status in ('open', 'rolling_back', 'rolled_back', 'resolved')),
  version text not null,
  previous_version text,
  job_status text not null,
  reversible boolean not null,
  not_reversible_because jsonb not null default ('[]'),
  snapshot_path text,
  approval_id text not null,
  accepted_by text not null,
  opened_at timestamptz not null,
  updated_at timestamptz not null
);
create index code_incidents_project on code_incidents (project_id, opened_at desc);

-- Append-only; AUTOINCREMENT so the trail's order never reuses a deleted id.
create table code_incident_trail (
  id integer primary key autoincrement,
  incident_id uuid not null references code_incidents (id) on delete cascade,
  at timestamptz not null,
  actor text not null,
  action text not null check (action in ('opened', 'alert', 'rollback', 'rollback_refused', 'resolved', 'runner_update')),
  detail text not null
);
create index code_incident_trail_incident on code_incident_trail (incident_id, id);
