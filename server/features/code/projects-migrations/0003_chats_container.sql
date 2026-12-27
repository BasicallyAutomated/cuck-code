-- Projectless chats (2026-11-24; ./chats.ts): a
-- chat with no project still needs an owner record for its agent session (`agent_sessions.project_id` is not null and
-- the runtime keeps it non-null), so each person gets ONE hidden container project of kind `chats`. It has no folder,
-- no git and no sandbox, is never listed among projects (the scope predicate in ./projects-repo.ts reads `kind`), and
-- is never promoted: a chat leaves it by moving its session into a real project. Every other project is `project`.
alter table code_projects add column kind text not null default 'project' check (kind in ('project', 'chats'));
-- One container per person: a race between two first chats finds the other's row instead of making a second.
create unique index code_projects_one_chats on code_projects (owner_id) where kind = 'chats';
