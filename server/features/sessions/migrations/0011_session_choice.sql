-- The model and effort a person picked for a session (2026-11-25; src/api/contract/code.ts › CodeSession.modelId / effort). `model_id`: a
-- model id or `auto` (the routing ladder picks each message's), null for no pick; `effort`: one of the efforts, null for
-- the defaults. Kept on the session so every device opens it with the same choice; a fork copies them.
alter table agent_sessions add column model_id text check (model_id is null or length(model_id) between 1 and 200);
alter table agent_sessions add column effort text check (effort is null or effort in ('low', 'medium', 'high', 'max'));
