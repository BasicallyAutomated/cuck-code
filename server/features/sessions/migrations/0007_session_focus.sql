-- A session's focus (cc/areas, 2026-11-21; src/api/contract/code.ts › CodeSession.focusPath): the folder of
-- the project the session works in. `focus_path` is root-relative POSIX (null: the project root); it is the START
-- folder for instruction loading (that folder's CLAUDE.md / AGENTS.md and each ancestor's up to the root) and its
-- area is the session's PRIMARY area for memory. `area_id` is the confirmed area holding the focus (`areaForPath`),
-- null when the focus is under none; it is set to null if the area row goes.
alter table agent_sessions add column focus_path text;
alter table agent_sessions add column area_id uuid references code_project_areas (id) on delete set null;
