-- Canary secrets (A3.19; DESIGN § Harness ideas 15): one row each time a project's canary credential was seen
-- leaving, in a request through its sandbox's egress proxy (`egress`) or in a request to a model (`model`). The value
-- is never kept: only where it was seen, the destination host (egress) and the session (model). While a project has
-- an OPEN trip its sessions are stopped and refused, and its sandbox is stopped and not made again, until someone
-- who manages the project clears it (server/features/project-secrets/canary/trips.ts, the only writer, on the
-- system handle). People who can see the project can read its trips. Both dialects (L.7); row-level security is
-- Postgres's.
create table project_canary_trips (
  id uuid primary key,
  project_id uuid not null references code_projects (id) on delete cascade,
  org_id uuid references orgs (id) on delete cascade,
  source text not null check (source in ('egress', 'model')),
  seen_in text not null check (
    seen_in in ('target', 'headers', 'body', 'tunnel', 'system', 'message', 'tool_result', 'tool_input')),
  host text check (host is null or length(host) <= 260),
  session_id uuid,
  sandbox_id text check (sandbox_id is null or length(sandbox_id) <= 64),
  killed_sessions jsonb not null default '[]',
  attention_ids jsonb not null default '[]',
  state text not null default 'open' check (state in ('open', 'cleared')),
  tripped_at timestamptz not null,
  cleared_at timestamptz,
  cleared_by uuid references users (id) on delete set null
);
create index project_canary_trips_open on project_canary_trips (project_id) where state = 'open';
create index project_canary_trips_project on project_canary_trips (project_id, tripped_at desc);
