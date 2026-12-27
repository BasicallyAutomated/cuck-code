-- A Chat-tab chat's settings, kept on its session (one chat, step 14b: every Chat-tab feature survives on the one chat;
-- ../turn-context.ts). Numbered 0030 to leave 0025-0029 to the lanes adding session columns at the same time.
--
--  - `assistant_id`: the custom assistant the chat was started with (the agents API's `Assistant.id`), kept as it was.
--  - `knowledge_base_ids`: the knowledge bases whose passages open each reply (a JSON array of ids).
--  - `use_memory`: false: the session's turns get no memory (no block, no recall, no memory tools), as a chat's switch.
--  - `temporary`: a temporary chat's session (set at its start, never changed): its turns get no memory either.
alter table agent_sessions add column assistant_id text check (assistant_id is null or length(assistant_id) between 1 and 100);
alter table agent_sessions add column knowledge_base_ids jsonb not null default '[]';
alter table agent_sessions add column use_memory boolean not null default true;
alter table agent_sessions add column temporary boolean not null default false;
