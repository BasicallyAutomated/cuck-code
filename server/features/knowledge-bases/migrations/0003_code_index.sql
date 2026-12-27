-- The project index (docs/architecture/knowledge-index.md): every tracked text file of a project, its chunks, their
-- words (FTS5) and vectors (Float32 BLOBs by content hash), its symbols and edges, and its systems (many-to-many).
-- One migration is the whole contract: the systems / symbols lane and the reranker lane add no tables of their own.
--
-- FTS5 rowids: knowledge_index_fts rowid = knowledge_index_chunks.rowid_; knowledge_names_trigram rowid =
-- knowledge_symbols.rowid_; knowledge_paths_trigram rowid = knowledge_files.rowid_. Each is an explicit
-- `integer primary key autoincrement` (an alias of the rowid that VACUUM or a dump keeps, and that is never reused),
-- never an implicit rowid. The FTS tables are contentless (the text lives in the row tables): a writer deletes an FTS
-- row by its rowid before the row it indexes, and the delete triggers at the end do the same for a cascade (an org,
-- a base or a document deleted), so no posting outlives its row.

create table knowledge_index_state (
  knowledge_base_id uuid primary key references knowledge_bases (id) on delete cascade,
  org_id uuid not null references orgs (id) on delete cascade,
  project_id uuid,
  root_kind text not null check (root_kind in ('git', 'folder', 'uploads')),
  status text not null check (status in ('idle', 'queued', 'indexing', 'failed')),
  index_version integer not null default 0,
  head_commit text,
  dirty_hash text,
  files_total integer not null default 0,
  files_indexed integer not null default 0,
  files_pending integer not null default 0,
  files_skipped integer not null default 0,
  chunks_total integer not null default 0,
  chunks_embeddable integer not null default 0,
  chunks_embedded integer not null default 0,
  symbols_total integer not null default 0,
  edges_total integer not null default 0,
  embed_model text,
  embed_dims integer,
  vectors_off_reason text,
  -- the spend guard (§10.5): the vectors still to make, estimated (dollars when the price is known, always tokens),
  -- and what a person approved (the server's own estimate at the time; null: nothing). An OK covers one remainder.
  embed_estimate_usd real,
  embed_approved_usd real,
  embed_estimate_tokens integer,
  embed_approved_tokens integer,
  skipped_json text not null default '{}',
  last_error text,
  started_at timestamptz,
  finished_at timestamptz,
  updated_at timestamptz not null
);
create unique index knowledge_index_state_project on knowledge_index_state (project_id) where project_id is not null;

create table knowledge_files (
  rowid_ integer primary key autoincrement,
  id uuid not null unique,
  knowledge_base_id uuid not null references knowledge_bases (id) on delete cascade,
  org_id uuid not null references orgs (id) on delete cascade,
  path text not null,
  blob_sha text not null,
  language text,
  kind text not null check (kind in ('code', 'doc', 'config', 'test', 'data', 'generated', 'vendored', 'other')),
  state text not null check (state in ('pending', 'indexed', 'skipped')),
  skip_rule text,
  embed_policy text not null default 'full' check (embed_policy in ('full', 'lexical-only')),
  size_bytes integer not null,
  truncated integer not null default 0,
  analyzer text,
  last_commit text,
  last_author_day text,
  indexed_at timestamptz,
  unique (knowledge_base_id, path)
);
create index knowledge_files_state on knowledge_files (knowledge_base_id, state);

create table knowledge_index_chunks (
  rowid_ integer primary key autoincrement,
  id uuid not null unique,
  knowledge_base_id uuid not null references knowledge_bases (id) on delete cascade,
  org_id uuid not null references orgs (id) on delete cascade,
  file_id uuid references knowledge_files (id) on delete cascade,
  document_id uuid references knowledge_documents (id) on delete cascade,
  position integer not null,
  start_line integer,
  end_line integer,
  symbol_id uuid,
  heading_path text,
  -- every symbol the chunk defines, space-separated: the FTS `symbols` column is built from it on every write
  symbol_names text not null default '',
  content_hash text not null,
  embeddable integer not null default 1,
  display_text text not null,
  index_text text not null,
  summary text,
  check ((file_id is null) <> (document_id is null))
);
create index knowledge_index_chunks_file on knowledge_index_chunks (file_id, position);
create index knowledge_index_chunks_document on knowledge_index_chunks (document_id, position);
create index knowledge_index_chunks_base on knowledge_index_chunks (knowledge_base_id, content_hash);
-- the resident index's paged load (rowid order within a base) and the vectors' sweep (by content hash alone)
create index knowledge_index_chunks_base_rowid on knowledge_index_chunks (knowledge_base_id, embeddable);
create index knowledge_index_chunks_hash on knowledge_index_chunks (content_hash);

create virtual table knowledge_index_fts using fts5 (
  path, symbols, ident, heading, systems, body,
  content = '', contentless_delete = 1,
  tokenize = "unicode61 remove_diacritics 2 tokenchars '_'"
);
create virtual table knowledge_names_trigram using fts5 (name, content = '', contentless_delete = 1, tokenize = 'trigram');
create virtual table knowledge_paths_trigram using fts5 (path, content = '', contentless_delete = 1, tokenize = 'trigram');

create table knowledge_embeddings (
  content_hash text not null,
  model text not null,
  dims integer not null,
  vec blob not null,
  bits blob not null,
  created_at timestamptz not null,
  primary key (content_hash, model, dims)
);

create table knowledge_systems (
  id uuid primary key,
  knowledge_base_id uuid not null references knowledge_bases (id) on delete cascade,
  org_id uuid not null references orgs (id) on delete cascade,
  key text not null check (length(key) between 1 and 80),
  name text not null check (length(name) between 1 and 200),
  description text not null default '',
  kind text not null check (kind in ('area', 'module', 'package', 'plugin', 'app', 'service', 'layer', 'concept', 'other')),
  parent_id uuid references knowledge_systems (id) on delete set null,
  area_id uuid,
  status text not null default 'suggested' check (status in ('suggested', 'confirmed', 'ignored')),
  source text not null check (source in ('area', 'workspace', 'module-dir', 'doc', 'manifest', 'alias', 'community', 'person')),
  aliases_json text not null default '[]',
  created_at timestamptz not null,
  updated_at timestamptz not null,
  unique (knowledge_base_id, key)
);
create table knowledge_system_rules (
  id uuid primary key,
  system_id uuid not null references knowledge_systems (id) on delete cascade,
  kind text not null check (kind in ('path-glob', 'path-exclude', 'name-pattern', 'import-spec')),
  pattern text not null,
  role text not null default 'home' check (role in ('home', 'touches')),
  source text not null check (source in ('detected', 'person')),
  created_at timestamptz not null
);
create index knowledge_system_rules_system on knowledge_system_rules (system_id);
create table knowledge_item_systems (
  item_type text not null check (item_type in ('file', 'chunk', 'symbol')),
  item_id text not null,
  system_id uuid not null references knowledge_systems (id) on delete cascade,
  knowledge_base_id uuid not null,
  role text not null check (role in ('home', 'touches')),
  source text not null check (source in ('path-rule', 'import-graph', 'reference', 'co-change', 'doc-mention', 'llm', 'person', 'inherited')),
  confidence real not null check (confidence >= 0 and confidence <= 1),
  evidence text,
  primary key (item_type, item_id, system_id, source)
);
create index knowledge_item_systems_by_system on knowledge_item_systems (system_id, item_type, item_id);
create index knowledge_item_systems_by_base on knowledge_item_systems (knowledge_base_id, item_type);

create table knowledge_symbols (
  rowid_ integer primary key autoincrement,
  id uuid not null unique,
  knowledge_base_id uuid not null references knowledge_bases (id) on delete cascade,
  file_id uuid not null references knowledge_files (id) on delete cascade,
  name text not null,
  qualified_name text not null,
  kind text not null check (kind in ('function', 'method', 'class', 'interface', 'type', 'enum', 'const', 'variable',
    'module', 'route', 'table', 'column', 'test', 'component', 'macro', 'struct', 'trait', 'impl', 'namespace', 'other')),
  signature text,
  doc text,
  start_line integer not null,
  end_line integer not null,
  exported integer not null default 0,
  language text not null
);
create index knowledge_symbols_name on knowledge_symbols (knowledge_base_id, name);
create index knowledge_symbols_qname on knowledge_symbols (knowledge_base_id, qualified_name);
create index knowledge_symbols_file on knowledge_symbols (file_id);
create table knowledge_edges (
  knowledge_base_id uuid not null references knowledge_bases (id) on delete cascade,
  from_type text not null check (from_type in ('file', 'symbol')),
  from_id text not null,
  to_type text not null check (to_type in ('file', 'symbol', 'external')),
  to_id text not null,
  kind text not null check (kind in ('imports', 'calls', 'references', 'contains', 'extends', 'implements', 'tests', 'co-changes', 'routes-to')),
  confidence real not null,
  resolution text not null check (resolution in ('import-map', 'same-file', 'same-module', 'unique-name', 'suffix', 'fuzzy', 'scip')),
  count integer not null default 1,
  primary key (from_type, from_id, to_type, to_id, kind)
);
create index knowledge_edges_to on knowledge_edges (to_type, to_id, kind);
create index knowledge_edges_base on knowledge_edges (knowledge_base_id, kind);

create table knowledge_rerank_cache (
  model text not null,
  instruction_hash text not null,
  query_hash text not null,
  content_hash text not null,
  score real not null,
  created_at timestamptz not null,
  primary key (model, instruction_hash, query_hash, content_hash)
);
create index knowledge_rerank_cache_age on knowledge_rerank_cache (created_at);

-- A cascade (an org, a base, a file or a document deleted) never leaves a contentless posting behind.
create trigger knowledge_index_chunks_fts_delete after delete on knowledge_index_chunks begin
  delete from knowledge_index_fts where rowid = old.rowid_;
end;
create trigger knowledge_symbols_trigram_delete after delete on knowledge_symbols begin
  delete from knowledge_names_trigram where rowid = old.rowid_;
end;
create trigger knowledge_files_trigram_delete after delete on knowledge_files begin
  delete from knowledge_paths_trigram where rowid = old.rowid_;
end;
