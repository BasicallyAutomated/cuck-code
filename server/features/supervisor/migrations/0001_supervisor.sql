-- The supervisor (A2b.8; server/features/supervisor): is each agent making progress on its goal? Three tables:
--
--   supervisor_thresholds  what counts as stalled, looping, unanswered or burning, per organisation (project_id '')
--                          or per project; a project's row beats its organisation's, which beats the defaults
--   supervisor_targets     one row per watched thing (a session, a subagent, a queued run): the signal it shows now,
--                          the last rung of the escalation ladder taken and when, and when the cheap model last judged
--                          it (the claim that keeps two servers from judging it twice in one slot)
--   supervisor_events      every step taken, written on the session: what was seen, what was done, the light
--
-- A target and its events are the person's whose session it is (the same policy shape as the attention inbox); the
-- supervisor's tick writes them in system scope. Thresholds are the organisation's.

create table supervisor_thresholds (
  id uuid primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  -- '' for the organisation's own row; else the project's id.
  project_id text not null default '',
  thresholds jsonb not null,
  updated_by uuid references users (id) on delete set null,
  updated_at timestamptz not null
);
create unique index supervisor_thresholds_scope on supervisor_thresholds (org_id, project_id);

create table supervisor_targets (
  target_key text primary key,
  user_id uuid not null references users (id) on delete cascade,
  org_id uuid references orgs (id) on delete cascade,
  project_id text not null,
  session_id text,
  -- The contract's SupervisorSignal target: session, subagent, automation or task.
  target jsonb not null,
  signal text check (signal in ('queue_stuck', 'stalled', 'looping', 'unanswered_prompt', 'budget_burn', 'drifting')),
  last_action text check (last_action in ('nudge', 'restart_from_checkpoint', 'stronger_model', 'pause', 'reassign')),
  last_action_at timestamptz,
  health text not null default 'green' check (health in ('green', 'amber', 'red')),
  judged_at timestamptz,
  -- The stronger model the ladder chose (the session reads it at its next turn; null: no change).
  model_override text,
  -- While the attention item of a pause (or a hand-over) is open, the target's queued work parks at its claim.
  hold_attention_id uuid,
  updated_at timestamptz not null
);
create index supervisor_targets_session on supervisor_targets (user_id, project_id, session_id);

create table supervisor_events (
  id uuid primary key,
  target_key text not null references supervisor_targets (target_key) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  org_id uuid references orgs (id) on delete cascade,
  project_id text not null,
  session_id text,
  signal jsonb not null,
  action jsonb not null,
  health text not null check (health in ('green', 'amber', 'red')),
  ledger jsonb,
  attention_id uuid,
  at timestamptz not null
);
create index supervisor_events_target on supervisor_events (target_key, at desc, id);
create index supervisor_events_project on supervisor_events (user_id, project_id, at desc);
