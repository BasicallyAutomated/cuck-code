-- A project's Claude account (A4e.5; design § AI accounts › Claude Code accounts). A Claude subscription belongs to
-- ONE person (Anthropic's terms, docs/w0/A0.7), so the assignment is per project AND person: in this project, this
-- person's Claude Code runs (the engine, its subagents, the `claude` launcher) run as this account and no other.
-- Strict: no row means Claude Code does not start there; nothing falls back to another account. Deleting the account
-- deletes its assignments (cascade), so the project becomes unassigned, never silently re-billed. `project_id` is
-- text like a pool's owner id (the projects module comes later in the module order); the service checks the project
-- is one the person can see. Both dialects (local mode keeps them too); row-level security is Postgres's.
create table ai_claude_assignments (
  org_id uuid not null references orgs (id) on delete cascade,
  project_id text not null check (length(project_id) between 1 and 80),
  user_id uuid not null references users (id) on delete cascade,
  account_id uuid not null references ai_accounts (id) on delete cascade,
  updated_at timestamptz not null,
  primary key (org_id, project_id, user_id)
);
create index ai_claude_assignments_account on ai_claude_assignments (account_id);
