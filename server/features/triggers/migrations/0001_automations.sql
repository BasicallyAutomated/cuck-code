-- The server's own triggers and outputs (A2b.5, A2b.6; server/features/triggers): what starts work on a project
-- without a person (a schedule, a signed webhook in, a monitor), each FIRING of one (once per event: a slot, a
-- webhook id, a monitor's failing condition), what a firing made (a report, a notification, a task, a branch ready
-- for review), and the outgoing signed webhooks with their attempts.
--
-- A trigger is its person's (it runs as them, re-checked each run): the policies match `user_id` only.

create table automation_triggers (
  id uuid primary key,
  user_id uuid not null references users (id) on delete cascade,
  org_id uuid references orgs (id) on delete cascade,
  project_id uuid not null references code_projects (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  enabled boolean not null default true,
  -- The contract's TriggerSource and TriggerAction.
  source jsonb not null,
  action jsonb not null,
  -- The signing secret, sealed (developers/secrets.ts): incoming webhooks are checked with it, outgoing ones signed.
  secret_sealed text not null,
  secret_preview text not null,
  -- A schedule's last fired slot (ms since the epoch); a new one fires only past it.
  last_slot bigint,
  -- A monitor's condition: failed checks in a row, which failing episode it is in, and whether that one fired.
  monitor_failures integer not null default 0,
  monitor_episode integer not null default 0,
  monitor_fired boolean not null default false,
  monitor_healthy boolean,
  monitor_checked_at timestamptz,
  last_fired_at timestamptz,
  created_at timestamptz not null,
  updated_at timestamptz not null
);
create index automation_triggers_project on automation_triggers (user_id, project_id, created_at, id);
create index automation_triggers_live on automation_triggers ((source->>'kind')) where enabled;

-- One row per event a trigger fired for: `event_key` is `slot:<ms>`, `webhook:<webhook-id>` or `monitor:<episode>`.
-- The unique key is what makes a slot fire once across a restart and refuses a replayed webhook id.
create table automation_firings (
  id uuid primary key,
  trigger_id uuid not null references automation_triggers (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  event_key text not null,
  -- What fired it (a webhook's body, a monitor's failed check), kept short; never a secret.
  detail jsonb not null default '{}',
  session_id uuid,
  fired_at timestamptz not null,
  unique (trigger_id, event_key)
);
create index automation_firings_trigger on automation_firings (trigger_id, fired_at desc);

-- What a firing made, one row per output position (so an output is made once even when its run is resumed).
create table automation_outputs (
  id uuid primary key,
  firing_id uuid not null references automation_firings (id) on delete cascade,
  trigger_id uuid not null references automation_triggers (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  project_id uuid not null,
  position integer not null check (position >= 0),
  kind text not null check (kind in ('report', 'notification', 'task', 'review_branch')),
  title text not null,
  body text not null,
  ref text,
  created_at timestamptz not null,
  unique (firing_id, position)
);
create index automation_outputs_project on automation_outputs (user_id, project_id, created_at desc);

-- An outgoing webhook: signed afresh on every attempt (same `webhook-id`), retried with backoff, then `failed`.
create table automation_deliveries (
  id uuid primary key,
  firing_id uuid not null references automation_firings (id) on delete cascade,
  trigger_id uuid not null references automation_triggers (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  position integer not null,
  url text not null,
  body text not null,
  state text not null check (state in ('pending', 'delivered', 'failed')),
  attempts integer not null default 0,
  last_status integer,
  last_error text,
  next_attempt_at timestamptz,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  unique (firing_id, position)
);
create index automation_deliveries_trigger on automation_deliveries (trigger_id, created_at desc);
