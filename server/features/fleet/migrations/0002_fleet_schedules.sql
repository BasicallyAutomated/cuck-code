-- Reservations with schedules and learned requests (DESIGN.md § Resource reservations; ledger A3.8, A3.10).
-- Server-wide like fleet_machines: only the fleet module reads them, in the system scope. Plain SQL in the subset
-- both dialects share (A1.2).

-- One schedule per machine: the windows (JSON, validated by the service on read and on write) in one time zone.
create table fleet_schedules (
  machine_id text primary key references fleet_machines (id) on delete cascade,
  time_zone text not null check (length(time_zone) between 1 and 64),
  windows text not null,
  updated_at timestamptz not null default (now()),
  updated_by text
);

-- The peak one project's one command used the last time it ran: the next run asks for it plus a margin.
create table fleet_learned_requests (
  project_id text not null check (length(project_id) between 1 and 80),
  command text not null check (length(command) between 1 and 400),
  peak_memory_bytes bigint not null check (peak_memory_bytes > 0),
  peak_cores numeric(7, 2) not null check (peak_cores >= 0),
  runs integer not null default 1 check (runs > 0),
  updated_at timestamptz not null default (now()),
  primary key (project_id, command)
);
