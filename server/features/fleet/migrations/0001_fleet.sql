-- The fleet board's machines and their reservations (DESIGN.md § Resource reservations). Server-wide, not a
-- tenant's: no row-level security, and only the fleet module reads it, in the system scope, behind its admin check.
-- Plain SQL in the subset both dialects share (A1.2: the same migration runs on SQLite in local mode).

create table fleet_machines (
  id text primary key check (length(id) between 3 and 40),
  label text not null check (length(label) between 1 and 80),
  -- The machine the server runs on. Exactly one row may say so (fleet_one_hub).
  is_hub boolean not null default false,
  -- Off: monitored only, no cap.
  reservation_on boolean not null default false,
  memory_bytes bigint,
  cores numeric(7, 2),
  max_jobs integer,
  updated_at timestamptz not null default (now()),
  updated_by text,
  constraint fleet_reservation_complete check (
    not reservation_on or (memory_bytes > 0 and cores > 0 and max_jobs > 0)
  ),
  -- The hub host shares its memory with the server itself: it can never be left uncapped.
  constraint fleet_hub_reserved check (not is_hub or reservation_on)
);

create unique index fleet_one_hub on fleet_machines (is_hub) where is_hub;
