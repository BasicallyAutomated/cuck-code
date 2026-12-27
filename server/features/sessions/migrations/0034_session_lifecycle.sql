-- Archive, the Trash and clear (design notes 2026-12-02 § C; ../lifecycle.ts, ../purge.ts, ../clear.ts;
-- src/api/contract/code.ts › CodeSession.archivedAt, clearedAt, `deleteCodeSession`, `listCodeShelf`).
--
--  - `archived_at`: Archive replaced Close. An archived session runs nothing, leaves the lists and keeps every row and
--    file (its status is `closed`, the word older clients read); the Archived list finds it, Unarchive brings it back.
--    Every session closed before this counts as archived, so it can be found again.
--  - `deleted_at`, `purge_after`: in the Trash (status `closed` too): hidden at once and restorable until
--    `purge_after` (30 days on; "Delete forever" and "Empty trash" set it to now), then the purge job deletes it.
--  - `cleared_at` (session and turns): a clear (`/clear`) marks every turn so far, with `rewound_at`, so every history
--    a turn is built from leaves it out; the transcript still shows those turns behind a divider.
alter table agent_sessions add column archived_at timestamptz;
alter table agent_sessions add column deleted_at timestamptz;
alter table agent_sessions add column purge_after timestamptz;
alter table agent_sessions add column cleared_at timestamptz;
alter table agent_turns add column cleared_at timestamptz;
update agent_sessions set archived_at = updated_at where status = 'closed';
create index agent_sessions_shelf on agent_sessions (user_id, deleted_at, archived_at) where status = 'closed';
create index agent_sessions_purge on agent_sessions (purge_after) where purge_after is not null;

-- The Claude Code conversations a clear let go of (../clear.ts): no longer the session's to resume, but still its
-- files, so its purge deletes them under every account they were on. Ids only.
create table engine_claude_retired (
  session_id uuid not null references agent_sessions (id) on delete cascade,
  account_id text not null check (length(account_id) between 1 and 100),
  engine_session_id text not null check (length(engine_session_id) between 1 and 200),
  retired_at timestamptz not null,
  primary key (session_id, account_id, engine_session_id)
);
