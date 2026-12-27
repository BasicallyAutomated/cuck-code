-- The LAN swarm (L.23; server/features/swarm): this copy of the app as the network knows it, the instances allowed to
-- use this machine (with this machine's ceiling for each), the one-time codes they pair with, and the instances this
-- app uses. Local mode; written in the subset both dialects share, so Postgres reads it too.

-- Who this instance is: one row, made at the first start. The id travels in beacons; the name is what peers show.
create table swarm_self (
  id text primary key check (id = 'self'),
  instance_id text not null check (length(instance_id) between 8 and 80),
  name text not null check (length(name) between 1 and 80),
  created_at timestamptz not null
);

-- One-time codes another instance pairs with (10 minutes, one use). Only the code's SHA-256 is kept.
create table swarm_pairing_codes (
  code_hash text primary key check (length(code_hash) = 64),
  created_at timestamptz not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  peer_id text
);

-- Instances allowed to use THIS machine: the public half of their device key and this machine's ceiling for them
-- (sandbox by default; none < sandbox < direct < full). Removing one deletes its key (the row keeps its history).
create table swarm_peers (
  id text primary key check (length(id) between 3 and 60),
  instance_id text not null default '',
  name text not null check (length(name) between 1 and 80),
  public_key text unique,
  ceiling text not null default 'sandbox' check (ceiling in ('none', 'sandbox', 'direct', 'full')),
  paired_at timestamptz not null,
  last_seen_at timestamptz,
  removed_at timestamptz,
  constraint swarm_peers_removed_has_no_key check (removed_at is null or public_key is null)
);

-- Instances THIS app uses: where they serve, the certificate pinned at pairing, our peer id there, our device key
-- for them (its private half sealed under the app secret's `swarm` key, the instance id as the AAD) and the machine
-- row they are here (server/features/machines). Removing a link deletes the row, and so the key.
create table swarm_links (
  instance_id text primary key check (length(instance_id) between 8 and 80),
  name text not null,
  url text not null check (length(url) between 1 and 300),
  pin text not null check (length(pin) = 64),
  peer_id text not null,
  public_key text not null,
  private_key_sealed text not null,
  machine_id text not null,
  paired_at timestamptz not null
);
