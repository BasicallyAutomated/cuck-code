-- A rewind that works on Claude Code (2026-12-02, "one chat everywhere" phase 2; ../claude-rewind.ts). Claude
-- Code's transcript cannot be cut in place, so a rewound chat continues from a FORK of it kept through the last entry
-- of the newest kept turn (`--resume-session-at <entry> --fork-session`), or, where that cannot be done, from a fresh
-- conversation with the summary handoff.
--
-- `engine_claude_turn_points`: the transcript entry each Claude Code turn ended on (its conversation's id and the
-- entry's uuid), kept when the turn ends. Ids only.
create table engine_claude_turn_points (
  session_id uuid not null references agent_sessions (id) on delete cascade,
  turn_id text not null check (length(turn_id) between 1 and 100),
  engine_session_id text not null check (length(engine_session_id) between 1 and 200),
  entry_id text not null check (length(entry_id) between 1 and 200),
  updated_at timestamptz not null,
  primary key (session_id, turn_id)
);

-- `engine_claude_rewinds`: a rewind the session's next Claude Code turn has not taken yet. `engine_session_id` and
-- `entry_id` set: fork that conversation through that entry. Both null: start fresh with the handoff (and say so).
create table engine_claude_rewinds (
  session_id uuid primary key references agent_sessions (id) on delete cascade,
  engine_session_id text check (engine_session_id is null or length(engine_session_id) between 1 and 200),
  entry_id text check (entry_id is null or length(entry_id) between 1 and 200),
  created_at timestamptz not null,
  check ((engine_session_id is null) = (entry_id is null))
);
