-- Hub API 2.3: the hub cards a session showed (a proposal parked in AutoHUB, a Front Pages publish staged there), so
-- they survive a relaunch, their presses are bound to a card this app holds, and the open ones are refreshed. Local
-- mode (SQLite); written in the shared subset, so Postgres reads it too.

-- One row per card, by its part id (`hub-approval-<approvalId>`, `hub-publish-<publishId>`); `ref_id` is the hub's id
-- (the approval or the publish), unique: a second call answering the same proposal updates the one card.
create table app_link_hub_cards (
  id text primary key check (length(id) between 1 and 200),
  kind text not null check (kind in ('approval', 'publish')),
  session_id text not null check (length(session_id) between 1 and 200),
  ref_id text not null unique check (length(ref_id) between 1 and 200),
  part_json jsonb not null,
  status text not null check (length(status) between 1 and 40),
  created_at timestamptz not null,
  updated_at timestamptz not null
);
create index app_link_hub_cards_session on app_link_hub_cards (session_id, created_at);
create index app_link_hub_cards_status on app_link_hub_cards (status);

-- The session notes an outcome leaves (`[AutoHUB] <title>: approved — …`): delivered at once as a continuation turn
-- when the person pressed in that session's own card and it was idle, otherwise read into the session's next turn.
create table app_link_hub_notes (
  id text primary key check (length(id) between 1 and 200),
  session_id text not null check (length(session_id) between 1 and 200),
  card_id text not null check (length(card_id) between 1 and 200),
  body text not null check (length(body) between 1 and 4000),
  created_at timestamptz not null,
  delivered_at timestamptz
);
create index app_link_hub_notes_pending on app_link_hub_notes (session_id, delivered_at);
