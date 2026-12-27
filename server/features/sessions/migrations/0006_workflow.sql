-- The workflow that started a session (A2b.16; ../workflow-of.ts): its check-budget level is the most specific one
-- for the session's tasks (workflow > session > project). Null for a session a person or an automation started.
alter table agent_sessions add column workflow_id text;
