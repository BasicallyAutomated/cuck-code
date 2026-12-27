-- The audit log (v2): append-only, per organisation, tamper-evident. Each event's `hash` is SHA-256 over its fields
-- and the previous event's hash (`prev_hash`; the first event chains to 64 zeros), in `seq` order, so changing,
-- deleting or reordering a stored row breaks the chain from there on (GET /v1/admin/audit/verify finds where).
-- The format is in server/features/audit/chain.ts.
-- Both dialects (L.7): the tables are in the shared subset; the append-only triggers and row-level security below are
-- Postgres's, and SQLite gets its own append-only triggers in ./0002_local_audit.sql (local mode's one person reads
-- the one organisation's log: the local guard stands where the policies stand).

create table audit_events (
  id uuid primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  -- The position in the organisation's chain (1, 2, …).
  seq bigint not null,
  -- Written from the server's clock (millisecond keys: cursor pages and the hash use the same value).
  at timestamptz not null,
  action text not null,
  actor_id text not null,
  actor_name text not null,
  target_kind text not null,
  target_id text not null,
  target_label text not null,
  ip_address text,
  -- More than the contract shows (before/after values); chained like the rest.
  details jsonb not null default '{}',
  prev_hash text not null,
  hash text not null,
  unique (org_id, seq)
);
create index audit_events_org_at on audit_events (org_id, at, id);
create index audit_events_org_actor on audit_events (org_id, actor_id);

-- The end of each organisation's chain: appends lock its row, so concurrent ones chain in order.
create table audit_heads (
  org_id uuid primary key references orgs (id) on delete cascade,
  seq bigint not null,
  hash text not null
);
