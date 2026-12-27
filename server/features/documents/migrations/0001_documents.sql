-- The canvas's documents (src/api/contract/documents.ts; issue engine-documents-assistants): markdown documents and
-- spreadsheets the person and their chats' replies write, and every version of each. A document is its owner's
-- (`owner_id`, like a session's `user_id`): every query names the owner, so anyone else's answers `not_found`.
--
-- `version` increments on every change (optimistic concurrency: an update names the version it was made from).
-- `excerpt` and `search_text` are derived on write, so the list never reads a body or a sheet.
-- `document_versions` keeps a full copy of every version, with who wrote it (the person, or a reply of the assistant).

create table documents (
  id uuid primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  owner_id uuid not null references users (id) on delete cascade,
  kind text not null default 'markdown' check (kind in ('markdown', 'sheet')),
  title text not null check (length(title) <= 500),
  body text not null check (length(body) <= 1000000),
  sheet jsonb,
  excerpt text not null,
  search_text text not null,
  version integer not null check (version >= 1),
  created_at timestamptz not null,
  updated_at timestamptz not null,
  check ((kind = 'sheet') = (sheet is not null))
);
create index documents_owner_updated on documents (owner_id, updated_at desc, id);

create table document_versions (
  document_id uuid not null references documents (id) on delete cascade,
  owner_id uuid not null references users (id) on delete cascade,
  version integer not null,
  title text not null,
  body text not null,
  sheet jsonb,
  author text not null check (author in ('user', 'assistant')),
  -- The assistant's versions only: whether its reply wrote the document or changed it, and what it did.
  action text check (action in ('created', 'edited')),
  summary text,
  created_at timestamptz not null,
  primary key (document_id, version)
);
