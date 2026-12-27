-- A chat's effort "none": no thinking at all (2026-12-11; ./choice.ts).
-- effort_level's check allows only low..max and SQLite cannot widen a check without rebuilding agent_sessions, so
-- "none" is stored as effort_level 'low' with thinking_off set, and read back as "none" (./choice.ts › savedEffortOf).
alter table agent_sessions add column thinking_off boolean not null default false;
