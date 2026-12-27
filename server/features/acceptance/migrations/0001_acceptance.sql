-- The acceptance list's server half (round two, HORIZON, A5.46; server/features/acceptance;
-- docs/architecture/long-horizon.md). The list itself is `.cuck/acceptance.json` in the repository; these tables
-- hold what the file cannot be trusted to hold:
--
--   code_acceptance_items      the criteria a PERSON approved, per item (its id, title, verify and their hash): an
--                              item whose criteria in the file differ from these is `unapproved` and never counts.
--                              Bootstrapped from the file the first time the server reads it.
--   code_acceptance_runs       every run of an item's verify the server made (`mark_passing`): the command, its exit
--                              code and the end of its output. Only these make an item `passing` while the list is
--                              enforced; a `passes: true` typed into the file has none behind it (`unverified`).
--   code_acceptance_proposals  a change to the criteria the agent proposed, waiting for a person's accept or drop.
--
-- Both dialects (L.7): the shared subset (no booleans: a run passed when its exit code is 0). The organisation's:
-- written only by server/features/acceptance/service.ts after its own access decision (the project's read or work).

create table code_acceptance_items (
  org_id uuid not null references orgs (id) on delete cascade,
  project_id uuid not null,
  item_id text not null,
  title text not null,
  verify jsonb not null,
  criteria_hash text not null,
  approved_by uuid references users (id) on delete set null,
  approved_at timestamptz not null,
  primary key (org_id, project_id, item_id)
);

create table code_acceptance_runs (
  id uuid primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  project_id uuid not null,
  item_id text not null,
  criteria_hash text not null,
  command text not null,
  exit_code integer,
  output text not null,
  session_id text,
  at timestamptz not null
);
create index code_acceptance_runs_item on code_acceptance_runs (org_id, project_id, item_id, at);

create table code_acceptance_proposals (
  id uuid primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  project_id uuid not null,
  change jsonb not null,
  reason text not null,
  status text not null check (status in ('pending', 'accepted', 'dropped')),
  session_id text,
  proposed_at timestamptz not null,
  decided_by uuid references users (id) on delete set null,
  decided_at timestamptz,
  outcome text
);
create index code_acceptance_proposals_project on code_acceptance_proposals (org_id, project_id, status);

-- code_acceptance_lists   one row per project once its list is ADOPTED: by a person reading it on the panel, or
--                         the server finding the file exactly as committed (never an agent's uncommitted file). Holds
--                         the approved init and smoke commands (the session's start runs these, never the file's
--                         own once they differ) and the spec as adopted. An adopted project never re-adopts, even
--                         with no approved items left.
create table code_acceptance_lists (
  org_id uuid not null references orgs (id) on delete cascade,
  project_id uuid not null,
  init text,
  smoke text,
  spec text,
  adopted_by uuid references users (id) on delete set null,
  adopted_at timestamptz not null,
  primary key (org_id, project_id)
);

-- code_acceptance_writes  the server's last write of the list in each tree (a lane's worktree, the project's folder):
--                         `mark_passing`'s evidence and a person's accepted change. What the list should hold there;
--                         an agent's hand edit (the session-end gate) is put back from it.
create table code_acceptance_writes (
  org_id uuid not null references orgs (id) on delete cascade,
  project_id uuid not null,
  tree text not null,
  file text not null,
  body text not null,
  at timestamptz not null,
  primary key (org_id, project_id, tree, file)
);
