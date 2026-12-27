-- AutoHUB agents as the app's machines (ledger L.20; ../hub-agents.ts). With the app linked to a hub, the fleet agents
-- the hub offers (its `hubMachines` frame) ARE machines here: no second pairing, no second list. One row per agent,
-- pointing at its `machines` row: its own (`hub-<hash>`, no device key until it pairs on the LAN with a code the hub
-- vouches for) or, merged by fingerprint, a machine already paired here (this app's own machine, also an agent).
-- What the hub last said is kept so the list survives a relaunch (offline until the hub speaks again); unlinking
-- deletes the rows and retires the agents' own machine rows (their leases and audit stay for their history).
-- Both dialects (L.8).
create table machine_hub_agents (
  agent_id text primary key check (length(agent_id) between 1 and 128),
  machine_id text not null unique references machines (id) on delete cascade,
  -- The agent is a machine paired here already (same fingerprint): one entry, the app's own ceiling decides.
  merged boolean not null default false,
  -- Its fingerprint is this host's (the app's own machine, not paired as a worker here): not capped by the offer.
  own_host boolean not null default false,
  -- The highest level the hub grants this app on it (P.24 decides at the hub; it still decides at every lease).
  max_level text not null check (max_level in ('none', 'sandbox', 'direct', 'full')),
  routes jsonb not null default '[]',
  online boolean not null default false,
  -- P.23: the device's notes from the hub's note store, as the hub last sent them.
  notes jsonb not null default '[]',
  offered_at timestamptz not null
);
