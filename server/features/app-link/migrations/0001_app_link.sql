-- Connections › AutoHUB (L.19; server/features/app-link): this app's one link to a hub (hub API 2.0), the projects
-- the person hid from it, and the outbox of rows waiting for it (server/core/link/outbox.ts). Local mode (SQLite);
-- written in the shared subset, so Postgres reads it too.

-- At most one link per app: the row's id is always 'link'. The device key's private half is sealed under the app
-- secret (L.2, purpose `app-link`) with the install id as the AAD; unlinking deletes the row and so the key.
create table app_links (
  id text primary key check (id = 'link'),
  install_id text not null check (length(install_id) between 1 and 200),
  hub_url text not null check (length(hub_url) between 1 and 2000),
  hub_name text not null,
  owner_name text not null,
  hub_version text not null,
  hub_api_version text not null,
  capabilities jsonb not null,
  heartbeat_ms integer not null check (heartbeat_ms between 100 and 600000),
  public_key text not null,
  private_key_sealed text not null,
  -- The last batch sequence the hub accepted (the next batch is up_seq + 1).
  up_seq integer not null default 0 check (up_seq >= 0),
  paired_at timestamptz not null,
  last_contact_at timestamptz
);

-- Projects the person hid from the hub (every other project is reachable by the people the hub permits).
create table app_link_hidden_projects (
  project_id uuid primary key references code_projects (id) on delete cascade,
  hidden_at timestamptz not null default (now())
);

-- Rows for the hub: delivered at least once, kept once per id at the hub (server/core/link/outbox.ts).
create table link_outbox (
  id uuid primary key,
  link_id text not null,
  kind text not null check (length(kind) between 1 and 40),
  occurred_at timestamptz not null,
  payload text not null,
  dedupe_key text not null check (length(dedupe_key) between 1 and 200),
  created_at timestamptz not null default (now()),
  attempts integer not null default 0,
  last_error text,
  claim_token text,
  claimed_until timestamptz,
  delivered_at timestamptz,
  unique (link_id, dedupe_key)
);
create index link_outbox_pending on link_outbox (link_id, delivered_at, created_at);
