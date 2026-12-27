-- Conversations, their participants, and messages as a TREE: a regenerated reply or an edited message is a sibling
-- (same parent) of the one it replaces. `on_path` marks the branch the conversation shows (positions 1..N, one
-- message each); `active_child_id` remembers each message's chosen reply, so switching back restores a branch.

create table chat_conversations (
  id uuid primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  owner_id uuid references users (id) on delete set null,
  kind text not null check (kind in ('assistant', 'direct', 'group', 'channel')),
  title text not null,
  -- Titled from the first message until someone names it.
  untitled boolean not null default false,
  temporary boolean not null default false,
  assistant_id text,
  space_id text,
  preview text not null default '',
  message_count integer not null default 0,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  context_tokens bigint not null default 0,
  last_model text,
  created_at timestamptz not null,
  updated_at timestamptz not null
);
create index chat_conversations_org_updated on chat_conversations (org_id, updated_at, id);
create index chat_conversations_temporary on chat_conversations (updated_at) where temporary;

create table chat_participants (
  conversation_id uuid not null references chat_conversations (id) on delete cascade,
  org_id uuid not null references orgs (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'admin', 'member')),
  pinned boolean not null default false,
  last_read_message_id uuid,
  primary key (conversation_id, user_id)
);
create index chat_participants_user on chat_participants (user_id);

create table chat_messages (
  id uuid primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  conversation_id uuid not null references chat_conversations (id) on delete cascade,
  parent_id uuid references chat_messages (id) on delete cascade,
  active_child_id uuid,
  on_path boolean not null default true,
  position integer not null check (position > 0),
  client_message_id text,
  role text not null check (role in ('user', 'assistant')),
  author_kind text not null check (author_kind in ('user', 'assistant', 'system')),
  author_id text not null,
  content text not null default '',
  -- MessagePart[] exactly as the contract has it (null: none).
  parts jsonb,
  status text not null check (status in ('complete', 'streaming', 'stopped', 'error')),
  error jsonb,
  model text,
  replaces_message_id uuid,
  reply_to_id uuid,
  edited_at timestamptz,
  input_tokens integer,
  output_tokens integer,
  -- Set by cancelMessage; the stream's runner polls it (another server instance may be running the stream).
  cancel_requested boolean not null default false,
  created_at timestamptz not null
);
create unique index chat_messages_path on chat_messages (conversation_id, position) where on_path;
create index chat_messages_parent on chat_messages (conversation_id, parent_id);
create index chat_messages_streaming on chat_messages (conversation_id) where status = 'streaming';

create table chat_feedback (
  message_id uuid not null references chat_messages (id) on delete cascade,
  org_id uuid not null references orgs (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  value text not null check (value in ('up', 'down')),
  reason text,
  created_at timestamptz not null default (now()),
  primary key (message_id, user_id)
);
