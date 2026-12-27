-- A reply's thumbs on the one chat (one chat, step 14c: every Chat-tab feature survives on the one chat;
-- ../turn-feedback.ts). The person's rating of a turn's reply (a reply's message id is its turn id), as the Chat tab
-- keeps it per message in `chat_feedback`: `up` or `down`, and for a thumbs-down the reason they picked. A session is
-- its person's, so one rating per turn.
create table agent_turn_feedback (
  turn_id text primary key check (length(turn_id) between 1 and 100),
  session_id uuid not null references agent_sessions (id) on delete cascade,
  value text not null check (value in ('up', 'down')),
  reason text check (reason is null or length(reason) <= 1000),
  updated_at timestamptz not null
);
create index agent_turn_feedback_session on agent_turn_feedback (session_id);
