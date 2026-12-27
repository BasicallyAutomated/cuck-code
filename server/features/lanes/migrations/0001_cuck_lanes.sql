-- Lane records (A2.21's open sub-line: "lane records in memory (a `cuck_lanes` table)"; devices D5): a branch, a working
-- tree and whoever works on it, kept past a restart. One row per `CuckLane` (server/features/lanes/store.ts), written
-- only through the `LaneStore`, every write a whole-row compare-and-swap on `version`.
--
-- The lane's tree is registered in `code_worktrees` (server/features/machines/migrations/0008_worktrees.sql, a module
-- that migrates after this one), whose `lane_id` names this row: that is the key from a lane to its tree. The columns
-- `tree_path`, `machine_id` and `lease_id` keep `CuckLane.tree` as the lane saw it (a worker lane's folder name and
-- lease) for the records made before a tree is registered.
create table cuck_lanes (
  id text primary key check (length(id) between 1 and 100),
  project_id uuid not null references code_projects (id) on delete cascade,
  title text not null check (length(title) between 1 and 200),
  branch text not null check (length(branch) between 1 and 250),
  -- The branch it merges into, and that branch's commit when the lane started.
  base text not null check (length(base) between 1 and 250),
  base_commit text not null check (length(base_commit) between 40 and 64),
  tree_path text not null check (length(tree_path) between 1 and 4096),
  -- A worker's id for a lane on a worker (A3.13; no reference: machines migrate after lanes), null on the hub.
  machine_id text check (machine_id is null or length(machine_id) between 3 and 60),
  lease_id text check (lease_id is null or length(lease_id) between 1 and 200),
  -- LaneWorker[] (src/api/contract/agents.ts).
  workers jsonb not null default '[]',
  -- The session that opened it (counts against that session's lane limit).
  opened_by text check (opened_by is null or length(opened_by) between 1 and 200),
  mode text not null check (mode in ('ask', 'acceptEdits', 'plan', 'auto', 'bypass')),
  -- Path claims (globs).
  claims jsonb not null default '[]',
  status text not null check (status in ('active', 'testing', 'waiting', 'ready', 'merging', 'merged', 'abandoned')),
  -- Lane ids that must merge first.
  depends_on jsonb not null default '[]',
  -- { status: TestJobStatus, commit } or null.
  last_test jsonb,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  -- When it was merged or abandoned (its tree is cleaned up a set time after).
  ended_at timestamptz,
  -- Its tree was removed (the branch stays until it is merged or deleted).
  tree_removed boolean not null default false,
  version integer not null default 0 check (version >= 0)
);
create index cuck_lanes_project on cuck_lanes (project_id, created_at);
create index cuck_lanes_open on cuck_lanes (status) where status not in ('merged', 'abandoned');
