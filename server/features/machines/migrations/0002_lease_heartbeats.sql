-- A lease's heartbeat (ledger A3.27; server/features/machines/leases.ts): the holder's session beats it while it is
-- alive (every audited call does, and the holder's keep-alive between calls). An open lease whose heartbeat is older
-- than the TTL has lost its owner: the fleet then finishes the jobs that produce a result and stops the ones that only
-- served the owner (server/features/fleet/orphans.ts). A lease that predates the column starts beating now.
-- Both dialects (L.8): SQLite adds no column with a computed default, so the column comes plain, every open lease starts
-- beating now, and only Postgres gets the default (the lease insert writes it on both: ../leases.ts).
alter table machine_leases add column heartbeat_at timestamptz;
update machine_leases set heartbeat_at = now() where heartbeat_at is null;
create index machine_leases_open_heartbeat on machine_leases (heartbeat_at) where ended_at is null;
