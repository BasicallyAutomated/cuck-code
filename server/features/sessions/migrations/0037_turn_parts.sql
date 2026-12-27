-- A reply's documents and apps on its session turn (one chat, lane 15d: the Chat tab's canvas on the one chat;
-- ../turn-parts.ts). The `document` and `app` parts a reply carries (the canvas's cards: a document it wrote or edited,
-- an app it made or changed; references, not copies), in the reply's order, kept beside the turn: a turn's own record
-- holds only what the runtime made. Written by the import of the Chat tab's chats (../chat-import.ts).
create table agent_turn_parts (
  turn_id text not null check (length(turn_id) between 1 and 100),
  session_id uuid not null references agent_sessions (id) on delete cascade,
  position integer not null check (position >= 0),
  part jsonb not null,
  primary key (turn_id, position)
);
create index agent_turn_parts_session on agent_turn_parts (session_id);
