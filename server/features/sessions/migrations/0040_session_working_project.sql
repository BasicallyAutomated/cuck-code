-- The project a chat with no project works in (2026-12-11): set by its agent's work_in_project or by the
-- person in its header; its turns then have that project's folder and tools, and the chat stays in the Chat tab.
-- Null: none (no folder). Only a chat in a chats container reads it (./projectless-runtime.ts › turnSessionOf).
alter table agent_sessions add column working_project_id text;
