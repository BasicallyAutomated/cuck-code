-- The spend limits (the Spending tab; server/features/spend-limits; src/api/contract/spend.ts): a dollar or token
-- amount per app, project, system or model and per day, week or month (UTC windows, as an AI account's budget), and
-- what 100% does (stop: the work parks; downgrade: a cheaper path; warn: only a notice).
--
--   spend_limits        one row per limit. Exactly one of amount_usd and amount_tokens is set (the routes check it).
--                       An AI account's own budget (ai_accounts.budget_*) and the AI policy's monthly ceiling
--                       (ai_policies.monthly_usd_ceiling) are shown as limits but stored where they always were.
--   spend_limit_events  what happened to a limit in one window: `warned` (its warning share), `reached` (100%),
--                       `resumed` (a person let work through until the window ends) and `parked` (a session's work
--                       was parked on it). The unique key is the claim: each warning is sent once per window, each
--                       session's park is written once per window.
--
-- Both dialects: no table-level checks; a later column is added one `alter` at a time.

create table spend_limits (
  id uuid primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  scope_kind text not null check (scope_kind in ('app', 'project', 'system', 'model', 'account')),
  scope_id text,
  amount_usd numeric check (amount_usd > 0),
  amount_tokens bigint check (amount_tokens > 0),
  limit_window text not null check (limit_window in ('day', 'week', 'month')),
  action text not null check (action in ('stop', 'downgrade', 'warn')),
  warn_pct integer not null default 80 check (warn_pct between 1 and 99),
  include_equivalent boolean not null default false,
  enabled boolean not null default true,
  resume_until timestamptz,
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null,
  updated_at timestamptz not null
);
create index spend_limits_org on spend_limits (org_id, scope_kind, scope_id);

create table spend_limit_events (
  id uuid primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  limit_id text not null,
  kind text not null check (kind in ('warned', 'reached', 'resumed', 'parked')),
  window_start timestamptz not null,
  -- The session a `parked` event is for; '' for the other kinds (so the unique key holds on both dialects).
  session_id text not null default '',
  spent numeric not null default 0,
  amount numeric not null default 0,
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null
);
create unique index spend_limit_events_once on spend_limit_events (limit_id, kind, window_start, session_id);
create index spend_limit_events_session on spend_limit_events (org_id, session_id, created_at);
