-- Edit, resend and regenerate make versions (one chat, step 14d; owner decision D1 2026-12-09: keep the ‹n/m›
-- navigator; re-typed from cc/edit-branches 0026). A turn's versions are the turns that follow the same turn
-- (../versions.ts):
--  - `parent_turn_id`: the turn this one followed in the conversation when it started (`:root` for a first turn). Set
--    when a turn is first saved; an older turn gets it when a rewind takes it out (its place is known then).
--  - `left_by`: the rewind or version switch that took the turn out (with `rewound_at`). The turns one rewind took out
--    together are one version's following conversation: a switch back to that version brings them back together.
alter table agent_turns add column parent_turn_id text;
alter table agent_turns add column left_by text;
create index agent_turns_parent on agent_turns (session_id, parent_turn_id) where parent_turn_id is not null;
