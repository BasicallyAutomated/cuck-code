-- The organisation's drive (the Files tab): folders and files. A file is a finished upload (an attachment) filed
-- into a folder; its bytes, type and size are the attachment's. Every member of the organisation sees the drive.
-- Both dialects (L.7): row-level security is Postgres's; local mode's drive is the one person's.

create table file_entries (
  id uuid primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  owner_id uuid not null references users (id) on delete cascade,
  -- Deleting a folder deletes everything inside it.
  parent_id uuid references file_entries (id) on delete cascade,
  kind text not null check (kind in ('folder', 'file')),
  name text not null check (length(name) between 1 and 255),
  attachment_id uuid references attachments (id) on delete cascade,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  check ((kind = 'file') = (attachment_id is not null))
);
create index file_entries_parent on file_entries (org_id, parent_id);
create index file_entries_owner on file_entries (org_id, owner_id);
