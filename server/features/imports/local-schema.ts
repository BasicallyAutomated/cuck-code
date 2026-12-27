/**
 * The SQLite form of the import's records (A2d.1, local mode): what `cuck --server local import` keeps in the CLI's
 * `local.db` (packages/cli/src/local/store.ts runs this beside its own tables). The server's own tables
 * (./migrations, `code_imports` and `code_import_items`) are the old hosted database: row-level security, `jsonb`, `gen_random_uuid`.
 * Local mode has one person and one process, so one row per import is the whole job: the project it filled, how far it
 * got, and what the steps found. A secret's VALUE is never a column anywhere: the findings are names and places, and
 * the values went to the vault (./local.ts).
 */
export const LOCAL_IMPORTS_SQLITE = `
create table if not exists local_imports (
  id text primary key,
  project_id text not null,
  name text not null,
  -- The folder as the person named it (a path is not a secret; a URL with credentials is not a source here).
  source_label text not null,
  phase text not null check (phase in ('fetching', 'staging', 'secrets', 'history', 'inventory', 'done', 'failed')),
  files_done integer not null default 0,
  files_total integer,
  bytes_done integer not null default 0,
  bytes_total integer,
  ignored integer not null default 0,
  history text check (history is null or history in ('kept', 'imported', 'pending')),
  history_note text,
  -- CodeImportInventory and CodeImportSecretFinding[] as JSON text.
  inventory text,
  secrets text,
  error_code text,
  error_message text,
  created_at integer not null,
  updated_at integer not null
);
create index if not exists local_imports_project on local_imports (project_id);
`;
