-- Rewind (A2.16; server/features/sessions/rewind.ts): going back to before a turn restores its checkpoint and takes
-- it and every later turn out of the conversation. The rows stay (the record of what happened, and their events stay
-- replayable by reply id); `rewound_at` marks them, and the history a turn is built from leaves them out.

alter table agent_turns add column rewound_at timestamptz;
