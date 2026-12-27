-- The spend tripwire (A2b.13; server/features/spend-tripwire; DESIGN § Harness ideas 16): an organisation's AI spend
-- jumping well above its normal rate pauses every agent in it and tells its admins, because a runaway loop shows up
-- as spend first.
--
--   spend_tripwire_settings  per organisation: the multiple of the baseline that trips it, the floor below which a
--                            quiet organisation is never tripped, the trailing window and the baseline period
--   spend_tripwire_trips     one row per trip: the rate, the baseline it was compared with, how many runs it paused;
--                            open until an admin resumes the organisation. ONE open trip per organisation (the
--                            partial unique index is the claim: two servers checking at once trip it once)
--
-- Both are the organisation's (row-level security on org_id); the check writes them in system scope.

create table spend_tripwire_settings (
  org_id uuid primary key references orgs (id) on delete cascade,
  factor numeric not null check (factor > 1),
  floor_usd_per_hour numeric not null check (floor_usd_per_hour >= 0),
  window_ms integer not null check (window_ms between 60000 and 86400000),
  baseline_ms integer not null check (baseline_ms between 3600000 and 2592000000),
  enabled boolean not null default true,
  updated_by uuid references users (id) on delete set null,
  updated_at timestamptz not null
);

create table spend_tripwire_trips (
  id uuid primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  state text not null check (state in ('open', 'resumed')),
  rate_usd_per_hour numeric not null,
  baseline_usd_per_hour numeric not null,
  factor numeric not null,
  window_ms integer not null,
  paused_runs integer not null default 0,
  -- The admins' inbox items it filed: the runs it parks wait on the first, and resuming resumes exactly the runs
  -- parked on these (never one a person parked on purpose).
  attention_ids jsonb not null default '[]',
  tripped_at timestamptz not null,
  resumed_at timestamptz,
  resumed_by uuid references users (id) on delete set null
);
create unique index spend_tripwire_open on spend_tripwire_trips (org_id) where state = 'open';
create index spend_tripwire_org on spend_tripwire_trips (org_id, tripped_at desc);
