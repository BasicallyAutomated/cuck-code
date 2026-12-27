-- The link as a full remote (hub API 2.1, P.3 and P.4; server/features/app-link/ops): what the hub's typed ops keep
-- on this app. Local mode (SQLite); written in the shared subset, so Postgres reads it too.

-- The hub job (a Launch Site project in one business) an app project belongs to (`projects.linkJob`). P.5 shows it and
-- P.8 files the project's spend under it. One job per project; linking again replaces it.
create table app_link_project_jobs (
  project_id uuid primary key references code_projects (id) on delete cascade,
  launch_site_job_id text not null check (length(launch_site_job_id) between 1 and 200),
  business_id text not null check (length(business_id) between 1 and 200),
  linked_by text not null check (length(linked_by) between 1 and 200),
  linked_at timestamptz not null
);

-- Hub tasks handed off to a session here (`tasks.handoff`): once per hub task, so asking again answers the same
-- session instead of starting a second one.
create table app_link_handoffs (
  hub_task_id text primary key check (length(hub_task_id) between 1 and 200),
  project_id uuid not null references code_projects (id) on delete cascade,
  session_id uuid not null,
  message_id text not null,
  title text not null,
  handed_by text not null check (length(handed_by) between 1 and 200),
  handed_at timestamptz not null
);
create index app_link_handoffs_project on app_link_handoffs (project_id);

-- The turns started through the link (`sessions.start` with a prompt, `sessions.steer`, `tasks.handoff`), by the reply
-- id the turn is re-attached with: a session subscription relays these, in order, and resumes them by id after a drop
-- or a relaunch (the Code API rebuilds a turn's events from what it saved). A turn's listed message id is not its
-- reply id, so only these can be read again safely; `sessions.stop` stops the newest one by default.
create table app_link_turns (
  run_key text primary key check (length(run_key) between 1 and 200),
  session_id uuid not null,
  project_id uuid not null references code_projects (id) on delete cascade,
  started_at timestamptz not null,
  seq integer not null
);
create index app_link_turns_session on app_link_turns (session_id, seq);
