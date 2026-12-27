-- The fleet minutes in local mode (L.3, L.7; server/core/fleet-minutes.ts): the job history the cost report reads its
-- machine time from, and the one rate it turns minutes into dollars with. In server mode the quotas module creates
-- both (server/features/quotas/migrations/0001_compute_quotas.sql) and Postgres records this file without running
-- it; the quotas module is not kept by the local app, so the kept reader brings its tables. Same columns as there.
create table fleet_job_runs (
  id uuid primary key,
  machine_id text not null,
  job_id text not null,
  org_id uuid references orgs (id) on delete cascade,
  project_id text,
  session_id text,
  label text not null default '',
  memory_bytes bigint not null default 0,
  cores numeric not null default 0,
  admitted_at timestamptz not null,
  seen_at timestamptz not null,
  ended_at timestamptz,
  unique (machine_id, job_id, admitted_at),
  check (ended_at is null or ended_at >= admitted_at)
);
create index fleet_job_runs_org on fleet_job_runs (org_id, admitted_at);
create index fleet_job_runs_session on fleet_job_runs (session_id) where session_id is not null;
create index fleet_job_runs_open on fleet_job_runs (machine_id) where ended_at is null;

create table compute_quotas (
  scope_kind text not null check (scope_kind in ('org', 'project')),
  scope_id uuid not null,
  org_id uuid not null references orgs (id) on delete cascade,
  max_machine_minutes integer check (max_machine_minutes >= 0),
  max_concurrent integer check (max_concurrent >= 0),
  overflow text not null default 'refuse' check (overflow in ('refuse', 'queue')),
  machine_rate_usd_per_hour numeric check (machine_rate_usd_per_hour >= 0),
  set_by uuid references users (id) on delete set null,
  set_at timestamptz not null,
  primary key (scope_kind, scope_id),
  check (scope_kind = 'org' or machine_rate_usd_per_hour is null)
);
create index compute_quotas_org on compute_quotas (org_id);
