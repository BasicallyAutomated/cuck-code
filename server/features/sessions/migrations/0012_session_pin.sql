-- A session the person pinned (2026-11-25; src/api/contract/code.ts › CodeSession.pinnedAt). `pinned_at`:
-- when it was pinned, null when it is not. Pinned sessions list first (the newest pin first) in a project's session
-- list and the projectless chats, and the Code tab's Pinned section lists them across projects (./pins.ts). Kept on
-- the session, so the pins follow the person to every device; closing a session unpins it.
alter table agent_sessions add column pinned_at timestamptz;
create index agent_sessions_pinned on agent_sessions (user_id, pinned_at desc) where pinned_at is not null;
