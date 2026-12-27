-- Machines as devices (2026-11-28,
-- and; ../devices.ts).
--
-- A `machines` row is one CONNECTION (an SSH machine, an AutoHUB agent, a paired worker); a device is the computer
-- itself, with every connection that reaches it, what it is (`kind`), what it runs on (`runs_on`, a VM's or a
-- container's host, and its id there), what it is for and its hardware. Membership is its own table, keyed by the
-- connection, with no foreign key to `machines`: an agent's row leaves and comes back with the hub link, and its
-- device (its profile, what runs on it) stays. Both dialects (L.8).
create table machine_devices (
  id text primary key check (length(id) between 3 and 60),
  owner_id uuid not null references users (id) on delete cascade,
  name text not null check (length(name) between 1 and 80),
  kind text not null default 'unknown' check (kind in ('unknown', 'physical', 'vm', 'container', 'cloud')),
  runs_on text references machine_devices (id) on delete set null,
  guest_id text check (guest_id is null or length(guest_id) between 1 and 40),
  role text check (role is null or length(role) between 1 and 200),
  -- MachineHardware (src/api/contract/machines.ts), measured over a connection or typed; null: unknown.
  hardware jsonb,
  created_at timestamptz not null default (now()),
  updated_at timestamptz not null default (now())
);
create index machine_devices_owner on machine_devices (owner_id);

-- Which device each connection is. `position` orders a device's connections (the first is used by default).
create table machine_device_routes (
  machine_id text primary key check (length(machine_id) between 3 and 60),
  device_id text not null references machine_devices (id) on delete cascade,
  position integer not null default 0,
  -- A person put it there (moved or separated it): never moved again by matching.
  pinned boolean not null default false
);
create index machine_device_routes_device on machine_device_routes (device_id);
