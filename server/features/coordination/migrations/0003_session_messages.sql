-- Messages one of a person's sessions sent another of theirs (2026-11-30; ../session-inbox.ts). The directory's own inbox
-- (../service.ts) lives in memory and reaches only a session that runs now; a message kept here waits, across
-- restarts, until the receiving session next runs a step on this app (its next turn's opening when it is idle or
-- stopped), is handed to its model in the untrusted envelope and shown in its chat, and is then marked delivered.
-- Both sessions are the same person's (`user_id`); deleting either session deletes the message.
create table coordination_session_messages (
  id uuid primary key,
  user_id uuid not null references users (id) on delete cascade,
  to_session_id uuid not null references agent_sessions (id) on delete cascade,
  from_session_id uuid not null references agent_sessions (id) on delete cascade,
  from_name text not null check (char_length(from_name) between 1 and 200),
  from_title text not null check (char_length(from_title) <= 500),
  from_project_id uuid references code_projects (id) on delete set null,
  from_project_name text check (char_length(from_project_name) <= 500),
  text text not null check (char_length(text) between 1 and 4000),
  sent_at timestamptz not null,
  delivered_at timestamptz
);
create index coordination_session_messages_waiting on coordination_session_messages (to_session_id, sent_at)
  where delivered_at is null;
