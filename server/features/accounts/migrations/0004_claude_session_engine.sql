-- Whether a project's sessions run on its Claude account (2026-11-20). Per project AND person, like the assignment. No row: the
-- sessions run on the Claude account whenever one resolves for the person (the project's own, else the app default);
-- `use_claude` false: they run on this app's own agent, billed to the API pools, even with an account assigned. The
-- assignment itself is untouched either way (the launcher and the engine still use it).
create table ai_claude_session_engines (
  org_id uuid not null references orgs (id) on delete cascade,
  project_id text not null check (length(project_id) between 1 and 80),
  user_id uuid not null references users (id) on delete cascade,
  use_claude boolean not null,
  updated_at timestamptz not null,
  primary key (org_id, project_id, user_id)
);
