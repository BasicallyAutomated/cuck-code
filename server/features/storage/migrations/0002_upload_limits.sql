-- Upload and import limits a server admin sets in Settings › Projects & data › Uploads and imports (2026-12-10:
--; ../upload-limits.ts). One row for the server. A null
-- column: this server's default (UPLOAD_MAX_BYTES, STORAGE_QUOTA_BYTES, IMPORT_MAX_BYTES, IMPORT_MAX_FILES,
-- IMPORT_DEADLINE_SECONDS); 0 in a size or count: no limit. Read on every upload and import, so a change applies at once.
create table server_upload_limits (
  id text primary key check (id = 'server'),
  upload_max_bytes bigint check (upload_max_bytes is null or upload_max_bytes >= 0),
  storage_quota_bytes bigint check (storage_quota_bytes is null or storage_quota_bytes >= 0),
  import_max_bytes bigint check (import_max_bytes is null or import_max_bytes >= 0),
  import_max_files bigint check (import_max_files is null or import_max_files >= 0),
  import_deadline_seconds bigint check (import_deadline_seconds is null or import_deadline_seconds > 0),
  set_by uuid references users (id) on delete set null,
  set_at timestamptz not null default (now())
);
