-- Realtime in local mode (SQLite, one engine process: docs/architecture/local-mode.md): the same four tables as
-- 0001/0002 in the shape SQLite runs. Postgres has its own (arrays, serials, the NOTIFY trigger and the numbering
-- function) and records this file without running it.
--
-- There is no LISTEN/NOTIFY: the hub is in the same process as every publisher (./hub.ts, the local bus). One
-- connection serialises every transaction, so an event's seq, given at insert, already follows commit order; it is
-- AUTOINCREMENT so a pruned or deleted seq is never handed out again (a resume cursor never goes back).
create table realtime_events (
  seq integer primary key autoincrement,
  org_id uuid,
  -- The audience's users, as a JSON array (Postgres: uuid[]).
  user_ids jsonb,
  except_user uuid,
  event jsonb not null,
  created_at timestamptz not null,
  check (org_id is not null or user_ids is not null)
);
create index realtime_events_created on realtime_events (created_at);

create table realtime_state (
  id boolean primary key default true check (id),
  pruned_through bigint not null default 0
);
insert into realtime_state (id, pruned_through) values (true, 0);

create table realtime_connections (
  id uuid primary key,
  user_id uuid not null references users (id) on delete cascade,
  org_id uuid,
  instance_id text not null,
  connected_at timestamptz not null default (now()),
  seen_at timestamptz not null default (now())
);
create index realtime_connections_user on realtime_connections (user_id);
create index realtime_connections_instance on realtime_connections (instance_id);

create table realtime_viewers (
  connection_id uuid not null references realtime_connections (id) on delete cascade,
  resource text not null,
  org_id uuid,
  user_id uuid not null,
  primary key (connection_id, resource)
);
create index realtime_viewers_resource on realtime_viewers (org_id, resource);
