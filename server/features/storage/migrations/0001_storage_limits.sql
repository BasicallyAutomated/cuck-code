-- Storage limits on coding projects' bytes (A1.5; server/features/storage/limits.ts): one row per organisation or
-- person a server admin set a limit for. No row: the server default (STORAGE_ORG_LIMIT_BYTES /
-- STORAGE_PERSON_LIMIT_BYTES). A null limit: none for that subject, whatever the default. Usage is MEASURED from the
-- folders, never counted here, so nothing can drift. Lowering a limit deletes nothing: only new bytes are refused.
-- System scope only (a server admin's setting, read by the services).

create table storage_limits (
  subject_kind text not null check (subject_kind in ('org', 'person')),
  subject_id uuid not null,
  limit_bytes bigint check (limit_bytes is null or limit_bytes > 0),
  set_by uuid references users (id) on delete set null,
  set_at timestamptz not null default (now()),
  primary key (subject_kind, subject_id)
);
