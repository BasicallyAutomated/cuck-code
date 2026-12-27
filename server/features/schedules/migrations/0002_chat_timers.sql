-- A chat's timers (2026-12-11; ../timers.ts). The chat's agent sets one (set_timer); when it goes off the
-- tick queues a turn in that same chat through the work queue (it waits while a reply runs, the person chats on).
-- `every_ms` null: once. `times` null: until cancelled. Ended or cancelled timers stay for the list.
create table chat_timers (
  id uuid primary key,
  session_id uuid not null references agent_sessions (id) on delete cascade,
  user_id uuid not null,
  org_id uuid,
  project_id uuid not null,
  label text not null check (length(label) between 1 and 80),
  message text not null check (length(message) between 1 and 2000),
  every_ms bigint check (every_ms is null or every_ms >= 60000),
  times integer check (times is null or times >= 1),
  fired integer not null default 0,
  next_at timestamptz not null,
  last_fired_at timestamptz,
  created_at timestamptz not null default (now()),
  cancelled_at timestamptz,
  ended_at timestamptz
);
create index chat_timers_due on chat_timers (next_at) where cancelled_at is null and ended_at is null;
create index chat_timers_session on chat_timers (session_id);
