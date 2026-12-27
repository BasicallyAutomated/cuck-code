-- Knowledge bases (src/api/contract/agents.ts `KnowledgeBase`): documents a person adds from their uploads, split
-- into passages an assistant chat searches when the knowledge base is on for it (../chat/context.ts). The passages are
-- searched by their words (BM25, in process) and, when an embedder is configured, by meaning too.

create table knowledge_bases (
  id uuid primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  owner_id uuid references users (id) on delete set null,
  name text not null,
  description text not null default '',
  created_at timestamptz not null,
  updated_at timestamptz not null
);
create index knowledge_bases_org on knowledge_bases (org_id, updated_at);

create table knowledge_documents (
  id uuid primary key,
  knowledge_base_id uuid not null references knowledge_bases (id) on delete cascade,
  org_id uuid not null references orgs (id) on delete cascade,
  attachment_id uuid,
  name text not null,
  mime_type text not null,
  size_bytes bigint not null default 0,
  status text not null check (status in ('queued', 'indexing', 'ready', 'failed')),
  chunk_count integer,
  error text,
  added_at timestamptz not null
);
create index knowledge_documents_base on knowledge_documents (knowledge_base_id, added_at);

create table knowledge_chunks (
  id uuid primary key,
  document_id uuid not null references knowledge_documents (id) on delete cascade,
  knowledge_base_id uuid not null references knowledge_bases (id) on delete cascade,
  org_id uuid not null references orgs (id) on delete cascade,
  position integer not null,
  text text not null,
  embedding text
);
create index knowledge_chunks_base on knowledge_chunks (knowledge_base_id, document_id, position);
