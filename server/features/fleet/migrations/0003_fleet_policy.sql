-- Machine tags, idle-only settings and change rules (DESIGN.md § Additions 7 and § Harness ideas 10; ledger A3.15,
-- A3.16). Server-wide like fleet_machines: only the fleet module reads them, in the system scope. Plain SQL in the
-- subset both dialects share (A1.2).

-- One row per machine that has any policy: its tags (a JSON array of words, read back through the tag rules) and
-- whether it only takes work while its person is away.
create table fleet_machine_policy (
  machine_id text primary key references fleet_machines (id) on delete cascade,
  tags text not null default '[]',
  idle_only boolean not null default false,
  min_idle_seconds integer not null default 300 check (min_idle_seconds between 30 and 86400),
  updated_at timestamptz not null default (now()),
  updated_by text
);

-- The change rules as one JSON document (a small, always-whole list; the service validates it on read and on write).
create table fleet_change_rules (
  id text primary key check (id = 'rules'),
  rules text not null,
  updated_at timestamptz not null default (now()),
  updated_by text
);
