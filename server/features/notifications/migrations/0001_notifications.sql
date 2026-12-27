-- In-app notifications (src/api/contract/notifications.ts). One row per recipient; any module creates them through
-- the `notify` hook, in its own transaction.

create table notifications (
  id uuid primary key,
  user_id uuid not null references users (id) on delete cascade,
  -- Listed only while the user works in this organisation; null: wherever they work (an invitation to another one).
  org_id uuid references orgs (id) on delete cascade,
  kind text not null,
  title text not null,
  body text not null,
  actor_id text,
  conversation_id text,
  message_id text,
  subject jsonb,
  -- Written from the server's clock (millisecond keys for cursor pages, server/core/db/paging.ts).
  created_at timestamptz not null,
  read_at timestamptz
);
create index notifications_user_created on notifications (user_id, created_at, id);
create index notifications_user_unread on notifications (user_id) where read_at is null;

-- Row-level security: a user reads and marks their own (in the current organisation, or org-less); any signed-in
-- request may create one for someone else in its organisation (a mention), or an org-less one (an invitation).
-- Local mode (SQLite) has one person: the local guard stands where these stand.
