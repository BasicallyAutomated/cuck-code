-- Legacy project import in local mode (SQLite, L.7): the item table in the shape 0001–0003 leave it on Postgres (every
-- phase and history value, the secret scan's findings, the analysis, the report, re-import, the chosen blocks), and
-- the memories an accepted report made. Postgres records this file and runs nothing of it. One person reads every
-- import here: the local guard stands where the policies stand.
create table code_import_items (
  id uuid primary key default (gen_random_uuid()),
  import_id uuid not null references code_imports (id) on delete cascade,
  position integer not null,
  name text not null check (length(name) between 1 and 120),
  scope text not null check (scope in ('server', 'org', 'personal')),
  source jsonb not null,
  source_label text not null,
  project_id uuid references code_projects (id) on delete set null,
  phase text not null default 'queued' check (
    phase in ('queued', 'fetching', 'staging', 'secrets', 'history', 'inventory', 'analysis', 'done', 'failed')),
  files_done bigint not null default 0,
  files_total bigint,
  bytes_done bigint not null default 0,
  bytes_total bigint,
  ignored integer not null default 0,
  history text check (history is null or history in ('kept', 'imported', 'pending')),
  history_note text,
  error_code text,
  error_message text,
  inventory jsonb,
  secrets jsonb,
  analysis jsonb,
  report jsonb,
  analysis_outputs jsonb,
  reimport_of uuid references code_import_items (id) on delete set null,
  heartbeat_at timestamptz,
  attempts integer not null default 0,
  blocks jsonb,
  blocks_saved_at timestamptz,
  unique (import_id, position)
);
create index code_import_items_import on code_import_items (import_id, position);
create index code_import_items_project on code_import_items (project_id) where project_id is not null;

create table code_import_memories (
  project_id uuid not null references code_projects (id) on delete cascade,
  proposal_id text not null check (length(proposal_id) between 1 and 200),
  import_id uuid not null references code_imports (id) on delete cascade,
  memory_id text not null,
  created_at timestamptz not null default (now()),
  primary key (project_id, proposal_id)
);
