-- Project memory documents (A2b.2; DESIGN § Long-horizon › Additions 2): each project's brief, plan, decision log
-- and "where I left off" handoff, written by its sessions and edited by people, every write a new version.
--
-- Tenant-scoped like the memory tables (org_id + row-level security). Which PROJECT's documents a caller reaches is
-- the memory visibility filter's decision (@cuckcode/memory `scopeVisibility`, the project anchors a caller holds),
-- applied in each query's WHERE before any count, exactly as it is for project-anchored memory notes.

create table project_documents (
  id uuid primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  project_id uuid not null references code_projects (id) on delete cascade,
  kind text not null check (kind in ('brief', 'plan', 'decisions', 'handoff')),
  current_version integer not null check (current_version > 0),
  updated_at timestamptz not null,
  unique (org_id, project_id, kind)
);

create table project_document_versions (
  document_id uuid not null references project_documents (id) on delete cascade,
  org_id uuid not null references orgs (id) on delete cascade,
  version integer not null check (version > 0),
  body text not null check (length(body) <= 64000),
  author_kind text not null check (author_kind in ('agent', 'person')),
  author_id uuid references users (id) on delete set null,
  session_id text,
  created_at timestamptz not null,
  primary key (document_id, version)
);
