-- A chat on sessions shared by link (one chat, lane 15d: the Chat tab's Share, re-done on the one chat; ../shares.ts).
-- One live link per session: its unguessable token, who may open it (`org`: the owner's organisation; `anyone`: anyone
-- signed in to this app) and the SNAPSHOT it serves (the messages up to its creation or last update, as JSON, and its
-- title then). View only: a chat on sessions is never copied into another person's chats. Stop sharing deletes the row,
-- so the token stops working at once; a later share makes a new one.
create table agent_session_shares (
  session_id uuid primary key references agent_sessions (id) on delete cascade,
  token text not null unique check (length(token) between 16 and 100),
  visibility text not null check (visibility in ('org', 'anyone')),
  owner_user_id uuid not null references users (id) on delete cascade,
  org_id uuid references orgs (id) on delete cascade,
  shared_by_name text not null check (length(shared_by_name) <= 200),
  title text not null check (length(title) <= 500),
  messages jsonb not null,
  created_at timestamptz not null,
  snapshot_at timestamptz not null,
  view_count integer not null default 0 check (view_count >= 0)
);
