-- Transfer from Claude Code (src/api/contract/claude-transfer.ts): one row per project and Claude Code source (a
-- second transfer of the same project from the same folder updates it, never a second row), what each part wrote,
-- and the claims that keep a re-applied bundle from writing anything twice. JSON is stored as text (both dialects).

create table claude_transfers (
  id uuid primary key,
  org_id uuid,
  project_id uuid not null references code_projects (id) on delete cascade,
  created_by uuid not null,
  source_slug text not null,
  status text not null check (status in ('queued', 'applying', 'done', 'partial', 'failed')),
  source text not null,
  exported_at timestamptz not null,
  parts text not null,
  counts text not null,
  secret_scan text not null,
  truncated text not null,
  applied text,
  warnings text not null default ('[]'),
  error_code text,
  error_message text,
  bundle_sha text not null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  unique (project_id, source_slug)
);
create index claude_transfers_project on claude_transfers (project_id, updated_at);

-- Memory files made into notes, by bundle path: the content hash says whether a re-import changed it.
create table claude_transfer_memories (
  project_id uuid not null references code_projects (id) on delete cascade,
  source_slug text not null,
  path text not null,
  content_sha text not null,
  memory_id text not null,
  created_at timestamptz not null,
  primary key (project_id, source_slug, path)
);

-- One handoff record per workflow run (replaced whole when the run is transferred again).
create table claude_transfer_handoffs (
  id uuid primary key,
  transfer_id uuid not null references claude_transfers (id) on delete cascade,
  run_id text not null,
  session_id text not null,
  name text,
  state text not null check (state in ('finished', 'was_running', 'unknown')),
  body text not null,
  unique (transfer_id, run_id)
);

-- The transcripts' kept turns, read-only history (never written into the project's files).
create table claude_transfer_transcripts (
  transfer_id uuid not null references claude_transfers (id) on delete cascade,
  session_id text not null,
  last_at timestamptz,
  body text not null,
  primary key (transfer_id, session_id)
);

-- The project's knowledge base for the repo's passages, and each indexed file's hash (unchanged files are skipped).
create table claude_transfer_knowledge (
  project_id uuid primary key references code_projects (id) on delete cascade,
  knowledge_base_id uuid not null
);
create table claude_transfer_knowledge_files (
  project_id uuid not null references code_projects (id) on delete cascade,
  path text not null,
  content_sha text not null,
  document_id uuid not null,
  primary key (project_id, path)
);

-- Sessions started by "Continue from Claude Code": their opening context carries the transfer.
create table claude_transfer_sessions (
  session_id uuid primary key,
  transfer_id uuid not null references claude_transfers (id) on delete cascade,
  created_at timestamptz not null
);
