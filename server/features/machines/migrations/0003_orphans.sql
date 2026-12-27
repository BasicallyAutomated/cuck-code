-- Orphaned jobs (ledger A3.27; server/features/machines/orphans.ts): a job whose owner (a lease with a heartbeat)
-- died, what it served, and what happened to it. Kept here so a hub restart remembers them: a result that was
-- finishing is still listed with its stored log for whoever re-attaches, and a stopped dev server still says why.
-- Server-wide, read in the system scope behind the fleet board's admin check; the fleet keeps the newest 50. Both
-- dialects (L.8).
create table machine_job_orphans (
  job_id text primary key check (length(job_id) between 1 and 200),
  machine_id text not null check (length(machine_id) between 1 and 200),
  label text not null,
  serves text not null check (serves in ('result', 'owner')),
  lease_id text not null check (length(lease_id) between 1 and 200),
  orphaned_at timestamptz not null,
  outcome text not null check (outcome in ('finishing', 'finished', 'stopping', 'stopped', 'stop-failed', 'reattached')),
  outcome_at timestamptz not null,
  grace_ends_at timestamptz,
  log_ref text,
  reattached_by text
);
create index machine_job_orphans_orphaned on machine_job_orphans (orphaned_at desc);
