-- Best-of-N (A5.9; server/features/best-of-n; DESIGN § Harness ideas › Getting it right item 4): two or three attempts
-- at one task, each on its own lane (branch and tree), scored by the verifier over the definition of done, one picked.
--
--   best_of_n_runs      one run per task attempt round. AT MOST ONE OPEN run per task in a project: a second "open"
--                       while one is running or awaiting its pick is refused by the partial unique index below, so
--                       two people (or a person and the reviewer) can never start parallel rounds of the same task
--   best_of_n_attempts  one row per attempt: its approach, its lane and branch, its session, what it spent (read from
--                       the session's ledger rows), the verifier's verdict. A branch belongs to one attempt only
--
-- Every write of a run is a compare-and-swap on `version` (the store, ./store-pg.ts). Visibility is the service's
-- rule: a run is its organisation's (row-level security on org_id), and the routes answer it only to someone who may
-- read its project (openForCode); a person in another organisation reads nothing, whatever id they name.

create table best_of_n_runs (
  id uuid primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  project_id uuid not null,
  -- The person who opened it: the attempts' sessions are theirs.
  owner_id uuid not null references users (id) on delete cascade,
  task_id text not null,
  task_title text not null,
  task_instructions text not null,
  reason text not null check (reason in ('hard', 'failed_attempt')),
  base text not null,
  mode text not null check (mode in ('ask', 'acceptEdits', 'plan', 'auto', 'bypass')),
  -- The session that opened it (it counts against that session's lane limit), or null when a person did.
  opened_by text,
  status text not null check (status in ('running', 'awaiting_pick', 'picked', 'closed')),
  picked_attempt_id uuid,
  -- A person's id, or `reviewer` for the reviewer subagent.
  picked_by text,
  picked_at timestamptz,
  cap_usd numeric not null check (cap_usd >= 0),
  max_attempts integer not null check (max_attempts >= 2),
  cleanup_at timestamptz,
  cleaned_at timestamptz,
  created_at timestamptz not null,
  version integer not null default 0,
  check ((status in ('picked', 'closed')) = (picked_attempt_id is not null))
);
create index best_of_n_runs_project on best_of_n_runs (org_id, project_id, created_at desc);
-- One open run per task.
create unique index best_of_n_runs_open_task on best_of_n_runs (org_id, project_id, task_id)
  where status in ('running', 'awaiting_pick');

create table best_of_n_attempts (
  id uuid primary key,
  run_id uuid not null references best_of_n_runs (id) on delete cascade,
  org_id uuid not null references orgs (id) on delete cascade,
  project_id uuid not null,
  position integer not null check (position >= 1),
  label text not null,
  model text,
  instructions text not null,
  lane_id text not null,
  branch text not null,
  session_id uuid,
  status text not null check (
    status in ('working', 'verifying', 'passed', 'failed', 'picked', 'not_picked', 'stopped', 'capped')
  ),
  spent_usd numeric not null default 0 check (spent_usd >= 0),
  -- {agrees, reasons, commit, at}; null until the verifier ran.
  verdict jsonb,
  finished_at timestamptz,
  unique (run_id, position),
  -- Two attempts never share a branch (their trees and indexes are their own).
  unique (org_id, project_id, branch)
);
