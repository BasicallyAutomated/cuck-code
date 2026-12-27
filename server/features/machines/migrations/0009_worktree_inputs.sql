-- A project's declared LOCAL INPUTS (devices D7; src/api/contract/worktrees.ts › WorktreeInputs): gitignored paths its
-- working trees need (NestedGame's `RawAssets`, `games/**/disc`), relative to the repository's root, globs allowed. Each
-- device links (or copies) them into a new tree from a source folder it keeps itself (never stored here: the hub never
-- reads a device's folders). One row per project that declares any; no row is an empty list.
create table code_worktree_inputs (
  project_id uuid primary key references code_projects (id) on delete cascade,
  -- A JSON array of paths (each `isWorktreeInputPath`, at most MAX_WORKTREE_INPUTS).
  paths jsonb not null default '[]',
  updated_by uuid references users (id) on delete set null,
  updated_at timestamptz not null default (now())
);
