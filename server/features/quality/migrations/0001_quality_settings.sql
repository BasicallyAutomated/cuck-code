-- Round two's quality switches (A5.42; server/features/quality; docs/architecture/quality-program.md): a project's
-- own values for the program's switches. One row per project; `switches` holds only the switches the project set
-- (a switch absent from it is its tiered default, packages/agent-runtime/src/quality/switches.ts), so a default
-- changed by the benchmark reaches every project that never chose. A benchmark arm (CUCK_QUALITY_ARM) is never
-- stored: it wins over this row for the run that carries it.
--
-- Both dialects (L.7): the table is in the shared subset. The organisation's (row-level security on org_id on the
-- old hosted database; the one local person on SQLite).

create table quality_settings (
  org_id uuid not null references orgs (id) on delete cascade,
  project_id uuid not null,
  switches jsonb not null default '{}',
  updated_by uuid references users (id) on delete set null,
  updated_at timestamptz not null,
  primary key (org_id, project_id)
);
