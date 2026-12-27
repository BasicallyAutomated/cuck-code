-- Changing a box over the LAN swarm (L.23; server/features/swarm/remote-changes.ts): this box's own rule for whether
-- the instances paired with it may change it (its machines' ceilings, Accept workers), off by default, and every
-- change one of them asked for, applied or refused, shown on this box (Settings › Working together). Local mode; the
-- subset both dialects share.

-- One row, made the first time the rule is set: no row means off.
create table swarm_settings (
  id text primary key check (id = 'settings'),
  allow_remote_changes boolean not null default false,
  changed_at timestamptz not null
);

-- Every change a paired instance asked of this box, with what this box did about it. Never updated.
create table swarm_remote_changes (
  id text primary key check (length(id) between 8 and 60),
  peer_id text not null check (length(peer_id) between 3 and 60),
  peer_name text not null check (length(peer_name) between 1 and 80),
  instance_id text not null check (length(instance_id) <= 80),
  kind text not null check (kind in ('ceiling', 'accept-workers')),
  -- The machine whose ceiling it was (its id and its name then); null for Accept workers.
  machine_id text check (length(machine_id) <= 80),
  machine_name text check (length(machine_name) <= 200),
  value text not null check (length(value) between 1 and 20),
  outcome text not null check (outcome in ('applied', 'refused')),
  reason text check (length(reason) <= 500),
  created_at timestamptz not null
);
create index swarm_remote_changes_recent on swarm_remote_changes (created_at);
