-- Shared memory (SQLite, L.5): the memory tables in the shape SQLite runs (0001 and 0002 were the archived server
-- mode's, L.13). The embedding is a Float32 BLOB, and a search reads the
-- rows the caller may see (the visibility WHERE) and ranks them in process, by cosine and by BM25 over those rows
-- only (server/features/memory/local-store.ts): a full-text index's corpus statistics (FTS5's bm25() included)
-- would let a note the caller cannot see change the score of one they can.
-- One person: the local guard stands where the policies stand; the engine's visibility filter still narrows inside
-- every query, before any ranking.

create table memory_items (
  id uuid primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  anchor_kind text not null,
  anchor_id text not null,
  kind text not null check (kind in ('fact', 'preference', 'procedure', 'tool')),
  category_id text,
  text text not null check (length(text) between 1 and 500),
  status text not null check (status in ('review', 'published', 'superseded', 'forgotten')),
  prov_person_id text,
  prov_source_id text,
  prov_source_kind text not null,
  prov_confidence double precision not null check (prov_confidence between 0 and 1),
  valid_from timestamptz not null,
  superseded_at timestamptz,
  superseded_by uuid references memory_items (id) on delete set null,
  tool_name text,
  u_retrieved integer not null default 0,
  u_cited integer not null default 0,
  u_ignored integer not null default 0,
  u_contradicted integer not null default 0,
  u_last timestamptz,
  embedding blob,
  embedding_model text,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  check ((kind = 'tool') = (tool_name is not null))
);
create index memory_items_anchor on memory_items (org_id, anchor_kind, anchor_id, status);
create index memory_items_created on memory_items (org_id, created_at desc, id);

create table memory_revisions (
  id uuid primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  memory_id uuid not null references memory_items (id) on delete cascade,
  -- Postgres numbers these with an identity column; here the store gives the next number in the same transaction.
  seq integer not null,
  change text not null,
  actor jsonb not null,
  before jsonb,
  after jsonb not null,
  related uuid,
  at timestamptz not null
);
create index memory_revisions_memory on memory_revisions (memory_id, seq);

create table memory_profiles (
  org_id uuid not null references orgs (id) on delete cascade,
  anchor text not null,
  text text not null,
  input_digest text not null,
  version integer not null,
  primary key (org_id, anchor)
);

create table memory_learned_sources (
  org_id uuid not null references orgs (id) on delete cascade,
  source_kind text not null check (source_kind in ('session', 'conversation')),
  source_id text not null,
  learned_through timestamptz not null,
  outcome text not null,
  updated_at timestamptz not null,
  primary key (org_id, source_kind, source_id)
);
