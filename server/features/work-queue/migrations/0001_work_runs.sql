-- The durable queue (A2b.1; server/features/work-queue): agent work as rows, not live requests. A run is one unit of
-- queued work (a session's next turn, a subagent, an automation step), run AS its person. It moves
--   queued -> running -> (parked -> resumed -> running)* -> done | failed
-- and a running run holds a LEASE (`holder`, `lease_expires_at`) that its worker renews with every heartbeat. A worker
-- that dies leaves the lease to expire; the resume sweep (at boot and every minute) puts the run back to `queued`
-- from its last finished step (`checkpoint`). A step's effect and the checkpoint that records it commit in ONE
-- transaction fenced on the lease, so a step runs once even when its worker is killed mid-queue.
--
-- A run is its person's: the policies match `user_id` only. The workers claim across people in system scope.

create table work_runs (
  id uuid primary key,
  user_id uuid not null references users (id) on delete cascade,
  org_id uuid references orgs (id) on delete cascade,
  project_id uuid not null references code_projects (id) on delete cascade,
  work jsonb not null,
  state text not null check (state in ('queued', 'running', 'parked', 'resumed', 'failed', 'done')),
  ledger jsonb not null,
  budget jsonb not null,
  -- Why it waits (the contract's ParkReason); set exactly while parked.
  parked jsonb,
  -- A run pinned to ONE account parks on that account's limit instead of using another (§ AI spend › Strict).
  named_account_id uuid,
  checkpoint text,
  -- What the work answered (a turn's last text), read by its follow-up run; never a secret.
  result text,
  -- Work to queue when this run is done (an automation's outputs after its session's turn).
  follow_up jsonb,
  priority integer not null default 0,
  attempts integer not null default 0 check (attempts >= 0),
  error text,
  dedupe_key text,
  holder text,
  lease_expires_at timestamptz,
  enqueued_at timestamptz not null,
  updated_at timestamptz not null,
  check ((state = 'parked') = (parked is not null)),
  check ((state = 'running') = (holder is not null and lease_expires_at is not null))
);
create unique index work_runs_dedupe on work_runs (user_id, dedupe_key) where dedupe_key is not null;
create index work_runs_ready on work_runs (priority desc, enqueued_at, id) where state in ('queued', 'resumed');
create index work_runs_leases on work_runs (lease_expires_at) where state = 'running';
create index work_runs_parked on work_runs (updated_at) where state = 'parked';
create index work_runs_project on work_runs (user_id, project_id, enqueued_at desc, id);
