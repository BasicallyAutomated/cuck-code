-- Attachments (uploaded files) and what uses them. Bytes live in object storage (core/storage) under
-- `<org_id>/<id>`; a row is the upload session while `pending`, the Attachment once `complete`.
-- Both dialects (L.7): the tables are in the shared subset; row-level security is Postgres's (local mode's one person
-- owns the one organisation's files: the local guard stands where the policies stand).

create table attachments (
  id uuid primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  user_id uuid references users (id) on delete set null,
  name text not null check (length(name) between 1 and 255),
  mime_type text not null,
  size_bytes bigint not null check (size_bytes >= 0),
  status text not null default 'pending' check (status in ('pending', 'complete')),
  storage_key text not null,
  -- The store's multipart id while pending (null for an empty file: written whole).
  multipart_id text,
  -- The next chunk index expected, the bytes received, and the parts stored (StoredPart[]).
  next_index integer not null default 0,
  received_bytes bigint not null default 0,
  parts jsonb not null default '[]',
  conversation_id uuid,
  width integer,
  height integer,
  created_at timestamptz not null default (now()),
  -- A pending upload is dropped after it; a complete one nothing references, too (the gc job).
  expires_at timestamptz not null,
  completed_at timestamptz
);
create index attachments_org on attachments (org_id, status);
create index attachments_expiry on attachments (expires_at);

-- What uses an attachment (a message, a file in the drive): unreferenced ones are collected.
create table attachment_refs (
  attachment_id uuid not null references attachments (id) on delete cascade,
  org_id uuid not null references orgs (id) on delete cascade,
  owner_kind text not null,
  owner_id uuid not null,
  primary key (attachment_id, owner_kind, owner_id)
);
create index attachment_refs_owner on attachment_refs (owner_kind, owner_id);
