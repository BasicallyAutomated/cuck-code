-- The two big moves' outcomes (P.9 publish, P.14 hub import), kept in the database so a relaunch still answers what
-- became of each. Local mode (SQLite); written in the shared subset, so Postgres reads it too.

-- One row per build publish the hub asked for or this app started, by the hub's publish id. `phase` and the piece
-- counts are the progress the Publish action shows; a row still `building` after a relaunch was interrupted.
create table app_link_publishes (
  publish_id text primary key check (length(publish_id) between 1 and 200),
  project_id text not null check (length(project_id) between 1 and 200),
  title text not null check (length(title) between 1 and 200),
  state text not null check (state in ('building', 'delivered', 'failed')),
  phase text not null check (phase in ('building', 'zipping', 'sending', 'delivering', 'done')),
  pieces_sent integer not null check (pieces_sent >= 0),
  pieces_total integer not null check (pieces_total >= 0),
  build_id text,
  version integer,
  url text,
  code text,
  message text,
  reported_failure integer not null check (reported_failure in (0, 1)),
  started_at timestamptz not null,
  updated_at timestamptz not null
);
create index app_link_publishes_project on app_link_publishes (project_id, started_at);

-- One row per import the hub staged for this app (`imports.fromHub`), by the hub's import id: the local import it
-- became, and how it ended. A row still `fetching` after a relaunch is watched again.
create table app_link_hub_imports (
  import_id text primary key check (length(import_id) between 1 and 200),
  local_import_id text not null check (length(local_import_id) between 1 and 200),
  name text not null check (length(name) between 1 and 200),
  state text not null check (state in ('fetching', 'imported', 'failed')),
  project_id text,
  reason text,
  reported integer not null check (reported in (0, 1)),
  started_at timestamptz not null,
  updated_at timestamptz not null
);
