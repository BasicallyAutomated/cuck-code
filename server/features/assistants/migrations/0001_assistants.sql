-- Custom assistants (src/api/contract/agents.ts › Assistant; issue engine-documents-assistants): instructions, the
-- knowledge bases they search and a default model, picked per chat (`agent_sessions.assistant_id`). Each is its
-- owner's (`owner_id`, like a session's `user_id`): every query names the owner. `tool_ids` and `knowledge_base_ids`
-- are JSON arrays of ids, kept as the person set them.
create table assistants (
  id uuid primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  owner_id uuid not null references users (id) on delete cascade,
  name text not null check (length(name) between 1 and 200),
  description text not null check (length(description) <= 2000),
  instructions text not null check (length(instructions) <= 20000),
  model_id text,
  tool_ids jsonb not null default '[]',
  knowledge_base_ids jsonb not null default '[]',
  created_at timestamptz not null,
  updated_at timestamptz not null
);
create index assistants_owner_created on assistants (owner_id, created_at, id);
