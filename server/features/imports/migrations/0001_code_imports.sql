-- Legacy project import (A2d.1, A2d.2, A2d.5; server/features/imports): one job per import, one item per project it
-- brings in (bulk: several). The job is durable: the items carry how far each got, so a restarted server resumes
-- where it stopped, and the project row an item fills is named on the item from the start, so a resumed import never
-- creates a second project. Only the person who started an import sees it.
--
-- Both dialects (L.7): `code_imports` is in the shared subset. `code_import_items` is Postgres's here (0002 and 0003
-- widen its checks with `alter table`, which SQLite cannot do); local mode's SQLite gets the item table in its final
-- shape from ./0004_local_imports.sql. Row-level security is Postgres's.

create table code_imports (
  id uuid primary key default (gen_random_uuid()),
  created_by uuid not null references users (id) on delete cascade,
  -- The organisation that was current when it started (an org project's tenant), or null.
  org_id uuid references orgs (id) on delete set null,
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'partial', 'failed')),
  -- CodeImportBudget: { maxFiles, maxBytes, deadlineSeconds }.
  budget jsonb not null,
  created_at timestamptz not null default (now()),
  updated_at timestamptz not null default (now()),
  started_at timestamptz,
  finished_at timestamptz
);
create index code_imports_creator on code_imports (created_by, updated_at);
