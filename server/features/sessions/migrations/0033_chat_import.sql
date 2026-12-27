-- The Chat tab's conversations brought into sessions (one chat, step 14e; ../chat-import.ts): what was brought into a
-- session from another store, so the import runs once per source and again only when the source changed since
-- (`source_updated_at`). The source's rows stay where they are (their retirement is step 17).
create table agent_session_imports (
  source_kind text not null check (source_kind in ('chat')),
  source_id text not null check (length(source_id) between 1 and 100),
  session_id uuid not null references agent_sessions (id) on delete cascade,
  source_updated_at timestamptz not null,
  imported_at timestamptz not null,
  primary key (source_kind, source_id)
);
create index agent_session_imports_session on agent_session_imports (session_id);
