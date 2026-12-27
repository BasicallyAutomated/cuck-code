-- Working trees on devices (2026-11-21, decisions D1–D7; src/api/contract/worktrees.ts): one registry of every
-- working tree of every project, on the hub (machine_id null) or a paired device, and a durable per-device queue of
-- operations waiting for an offline device (wipes first). Server-wide, read in the system scope behind the project's
-- and the machine's own checks (the machines module, ./0001). The canonical repository (the project's folder under
-- PROJECTS_ROOT, the main branch) is never a row here: it can never be wiped through the registry.
--
-- code_worktrees      one row per tree (D5). A device's `tree.inventory` reconciles its rows: a tree its complete
--                     report lacks becomes `missing`, an unregistered Cuck Code tree it reports is adopted. A wiped
--                     row stays (`wiped`, wiped_at) for the audit; lists leave it out. The device side knows a tree by
--                     its git config `cuck.tree` = id, and deletes only a folder whose config says so (D6).
-- device_operations   what a device must do when it next connects (D6: a wipe of an offline device's tree is QUEUED
--                     and runs after its next inventory). One open operation per tree; each is audited when it runs.

create table code_worktrees (
  id uuid primary key default (gen_random_uuid()),
  project_id uuid not null references code_projects (id) on delete cascade,
  -- The device: a paired machine, or null for the hub.
  machine_id text references machines (id) on delete cascade,
  -- `hub` under WORKTREES_ROOT, `hub_legacy` under <project>/<data folder>/worktrees (listed and wipeable, never made
  -- any more), `device` on a machine.
  location text not null check (location in ('hub', 'hub_legacy', 'device')),
  -- The folder on its device (absolute there; spaces allowed). Shown; a device never acts on a path the hub names.
  path text not null check (length(path) between 1 and 4096),
  branch text not null check (length(branch) between 1 and 250),
  base_commit text not null check (length(base_commit) between 40 and 64),
  synced_commit text check (synced_commit is null or length(synced_commit) between 40 and 64),
  head_commit text check (head_commit is null or length(head_commit) between 40 and 64),
  -- At the last report; null while unknown (an unknown count is treated as work: nothing is wiped on a guess).
  dirty_files integer check (dirty_files is null or dirty_files >= 0),
  ahead integer check (ahead is null or ahead >= 0),
  behind integer check (behind is null or behind >= 0),
  purpose text not null check (purpose in ('lane', 'task', 'best_of_n', 'crew', 'snapshot', 'manual', 'transfer')),
  -- Owner refs: the lane (lanes migrate first) and the session that hold it.
  lane_id text references cuck_lanes (id) on delete set null,
  session_id uuid references agent_sessions (id) on delete set null,
  status text not null default 'active'
    check (status in ('active', 'missing', 'wipe_queued', 'wiping', 'wiped', 'failed')),
  -- The declared local inputs (D7) as the device provided them: { linked: string[], missing: string[] }, or null when
  -- the project declares none.
  inputs jsonb,
  created_by uuid references users (id) on delete set null,
  last_seen_at timestamptz,
  created_at timestamptz not null default (now()),
  wiped_at timestamptz,
  -- Why the last wipe failed, in words (never a secret or a file's text).
  wipe_error text check (wipe_error is null or length(wipe_error) <= 2000),
  check ((machine_id is null) = (location <> 'device')),
  check ((status = 'wiped') = (wiped_at is not null))
);
-- One live tree per folder on a device (a wiped row frees its folder for a new tree).
create unique index code_worktrees_folder on code_worktrees (coalesce(machine_id, ''), path) where status <> 'wiped';
create index code_worktrees_project on code_worktrees (project_id, status);
create index code_worktrees_machine on code_worktrees (machine_id, status);
create unique index code_worktrees_lane on code_worktrees (lane_id) where lane_id is not null and status <> 'wiped';

create table device_operations (
  id uuid primary key default (gen_random_uuid()),
  machine_id text not null references machines (id) on delete cascade,
  tree_id uuid not null references code_worktrees (id) on delete cascade,
  -- Only `wipe` is queued today; `sync` and `push` are named so a later queue needs no table rebuild.
  kind text not null check (kind in ('wipe', 'sync', 'push')),
  -- A wipe's choice for a tree that holds work (D6): save it to the canonical repo first, or discard; null: wipe only
  -- if it is clean when it runs (else it fails `changed` and the tree goes back to `active` with the reason).
  mode text check (mode is null or mode in ('save', 'discard')),
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed', 'cancelled')),
  attempts integer not null default 0 check (attempts >= 0),
  requested_by uuid references users (id) on delete set null,
  requested_at timestamptz not null default (now()),
  started_at timestamptz,
  finished_at timestamptz,
  error text check (error is null or length(error) <= 2000)
);
create index device_operations_waiting on device_operations (machine_id, requested_at) where status in ('queued', 'running');
create unique index device_operations_open on device_operations (tree_id) where status in ('queued', 'running');
