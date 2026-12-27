-- Scheduled tasks (A5.5; server/features/schedules): a cron expression the app settles on its own tick, so it fires
-- while nobody is watching. `last_slot` is the last fired slot (ms since the epoch): a slot fires only past it, claimed
-- with a compare-and-swap on it in the transaction that queues the run. Each fired slot is a row of
-- `code_schedule_runs` (what the Schedules view lists) and a queued run that carries it out AS the schedule's person.
-- `kind` is what a run does: a prompt in a new session, or the project's dependency watch (A5.12).
--
-- Both dialects (the shared subset). A schedule is its person's: the policies match `user_id` only.

create table code_schedules (
  id uuid primary key,
  user_id uuid not null references users (id) on delete cascade,
  org_id uuid references orgs (id) on delete cascade,
  project_id uuid not null references code_projects (id) on delete cascade,
  kind text not null check (kind in ('prompt', 'dependency_watch')),
  prompt text not null check (char_length(prompt) between 1 and 4000),
  cron text not null,
  utc_offset_minutes integer not null default 0,
  -- The contract's CodeScheduleHours, or null.
  business_hours jsonb,
  mode text not null check (mode in ('plan', 'ask', 'acceptEdits')),
  enabled boolean not null default true,
  max_runs integer,
  runs integer not null default 0,
  last_slot bigint,
  created_at timestamptz not null,
  updated_at timestamptz not null
);
create index code_schedules_project on code_schedules (user_id, project_id, created_at, id);

-- One row per fired slot: written only by the slot's claim (so a second one means the claim failed).
create table code_schedule_runs (
  id uuid primary key,
  schedule_id uuid not null references code_schedules (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  project_id uuid not null,
  slot bigint not null,
  session_id uuid,
  fired_at timestamptz not null
);
create index code_schedule_runs_schedule on code_schedule_runs (schedule_id, fired_at desc);
create index code_schedule_runs_project on code_schedule_runs (user_id, project_id, fired_at desc);
