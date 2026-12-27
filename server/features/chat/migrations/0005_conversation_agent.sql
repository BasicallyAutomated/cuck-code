-- An assistant chat's agent (./agent.ts, decided 2026-11-20): every reply is a turn of an agent session, the
-- same as a Code session's, in the chat's own Scratch project. `agent_session_id` is that session (null until the
-- first reply starts it); `agent_mode` is the approval mode it starts in and is switched to (Ask first by default).
alter table chat_conversations add column agent_session_id text;
alter table chat_conversations add column agent_mode text not null default 'ask';
