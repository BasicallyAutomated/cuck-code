-- The sandbox egress log (A4b.3; runner/src/egress/log.ts): one row per request a sandbox made through its runner's
-- egress proxy, allowed or refused. It names the destination host and port and the decision, never a path, a query,
-- a header or a canary's value (the runner never sends them).
--
-- Written only by the sandbox-egress module from the runners' link frames (server/features/sandbox-egress/store.ts,
-- on the system handle: a runner's frame carries no person). People read a project's rows through row-level
-- security (the project's visibility). A row outlives a project it cannot be joined to (no foreign key): a borrowed
-- sandbox's scratch project has no code_projects row until it is handed over, and its log must not be lost.
-- Rows older than 30 days are pruned by the same writer.

create table sandbox_egress_log (
  id uuid primary key default (gen_random_uuid()),
  project_id uuid not null,
  runner_id text not null,
  sandbox_id text not null,
  request_id text not null,
  method text not null,
  host text not null,
  port integer not null,
  route text,
  decision text not null check (decision in ('allowed', 'refused')),
  reason text not null,
  status integer,
  bytes_up bigint not null,
  bytes_down bigint not null,
  canary text,
  started_at timestamptz not null,
  duration_ms integer not null,
  received_at timestamptz not null
);
create index sandbox_egress_log_project on sandbox_egress_log (project_id, started_at);
create index sandbox_egress_log_received on sandbox_egress_log (received_at);

-- Lines a runner dropped (its queue was full while its link was down): counted, so the log can say it is incomplete.
create table sandbox_egress_drops (
  runner_id text not null,
  dropped integer not null,
  received_at timestamptz not null
);
create index sandbox_egress_drops_runner on sandbox_egress_drops (runner_id, received_at);
