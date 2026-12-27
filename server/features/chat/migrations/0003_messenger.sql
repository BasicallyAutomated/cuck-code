-- Messenger conversations (direct, group, channel: src/api/contract/messaging.ts): threads, deletions, reactions and
-- delivery receipts.
--
-- A thread reply is a message with `thread_id` (its root, a message on the conversation's timeline). It is never on
-- the shown branch (`on_path` false), so the timeline, its counts and its unread numbers leave it out; its
-- `position` counts within the thread and `parent_id` is the reply before it (null for the first).
alter table chat_messages add column thread_id uuid references chat_messages (id) on delete cascade;
create index chat_messages_thread on chat_messages (thread_id, position) where thread_id is not null;

-- A deleted message keeps its place as a tombstone: empty content, no parts, no reactions.
alter table chat_messages add column deleted_at timestamptz;

-- The newest message that reached one of the participant's devices (receipts; never behind the read marker).
alter table chat_participants add column last_delivered_message_id uuid;

create table chat_reactions (
  message_id uuid not null references chat_messages (id) on delete cascade,
  org_id uuid not null references orgs (id) on delete cascade,
  conversation_id uuid not null references chat_conversations (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  emoji text not null check (length(emoji) between 1 and 32),
  created_at timestamptz not null,
  primary key (message_id, user_id, emoji)
);

-- Everyone in the conversation sees its reactions; each person adds and removes only their own (a message's author
-- also clears them all when deleting it).
