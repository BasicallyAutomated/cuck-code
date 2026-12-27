-- Accounts phase 4b (2026-12-04): this
-- app may be paired with several hubs at once, one `app_links` row each (../repo.ts). The row made before this keeps
-- its id 'link' and every value it had; a later pairing gets a fresh id. What a hub's ops keep here is that hub's
-- (`link_id`), so a frame, a page or a call from one hub never reads or changes another's. Local mode (SQLite);
-- written in the shared subset (a table is rebuilt where SQLite cannot drop a check or change a key).

-- Many links: no `id = 'link'` check. One row per hub address and per install (the same hub is never paired twice).
create table app_links_next (
  id text primary key check (length(id) between 1 and 64),
  install_id text not null unique check (length(install_id) between 1 and 200),
  hub_url text not null unique check (length(hub_url) between 1 and 2000),
  hub_name text not null,
  owner_name text not null,
  hub_version text not null,
  hub_api_version text not null,
  capabilities jsonb not null,
  heartbeat_ms integer not null check (heartbeat_ms between 100 and 600000),
  public_key text not null,
  private_key_sealed text not null,
  up_seq integer not null default 0 check (up_seq >= 0),
  paired_at timestamptz not null,
  last_contact_at timestamptz,
  linked_by_user_id text
);
insert into app_links_next (id, install_id, hub_url, hub_name, owner_name, hub_version, hub_api_version, capabilities,
    heartbeat_ms, public_key, private_key_sealed, up_seq, paired_at, last_contact_at, linked_by_user_id)
  select id, install_id, hub_url, hub_name, owner_name, hub_version, hub_api_version, capabilities, heartbeat_ms,
    public_key, private_key_sealed, up_seq, paired_at, last_contact_at, linked_by_user_id
  from app_links;
drop table app_links;
alter table app_links_next rename to app_links;

-- The person's settings per link (2.8's "Open this app inside AutoHUB"); the one row before this is the first link's.
-- No row reads as the defaults. Kept apart from `app_links`, so unlinking the first link and linking again keeps it.
create table app_link_settings_next (
  link_id text primary key check (length(link_id) between 1 and 64),
  hosted_ui integer not null check (hosted_ui in (0, 1))
);
insert into app_link_settings_next (link_id, hosted_ui)
  select 'link', hosted_ui from app_link_settings where id = 'settings';
drop table app_link_settings;
alter table app_link_settings_next rename to app_link_settings;

-- The hub job a project belongs to, per hub: each hub links the project to one of its own jobs.
create table app_link_project_jobs_next (
  link_id text not null default 'link' check (length(link_id) between 1 and 64),
  project_id uuid not null references code_projects (id) on delete cascade,
  launch_site_job_id text not null check (length(launch_site_job_id) between 1 and 200),
  business_id text not null check (length(business_id) between 1 and 200),
  linked_by text not null check (length(linked_by) between 1 and 200),
  linked_at timestamptz not null,
  primary key (link_id, project_id)
);
insert into app_link_project_jobs_next (link_id, project_id, launch_site_job_id, business_id, linked_by, linked_at)
  select 'link', project_id, launch_site_job_id, business_id, linked_by, linked_at from app_link_project_jobs;
drop table app_link_project_jobs;
alter table app_link_project_jobs_next rename to app_link_project_jobs;
create index app_link_project_jobs_project on app_link_project_jobs (project_id);

-- Hub tasks handed off here, once per hub task OF THAT HUB (two hubs' task ids are two tasks).
create table app_link_handoffs_next (
  link_id text not null default 'link' check (length(link_id) between 1 and 64),
  hub_task_id text not null check (length(hub_task_id) between 1 and 200),
  project_id uuid not null references code_projects (id) on delete cascade,
  session_id uuid not null,
  message_id text not null,
  title text not null,
  handed_by text not null check (length(handed_by) between 1 and 200),
  handed_at timestamptz not null,
  primary key (link_id, hub_task_id)
);
insert into app_link_handoffs_next (link_id, hub_task_id, project_id, session_id, message_id, title, handed_by,
    handed_at)
  select 'link', hub_task_id, project_id, session_id, message_id, title, handed_by, handed_at from app_link_handoffs;
drop table app_link_handoffs;
alter table app_link_handoffs_next rename to app_link_handoffs;
create index app_link_handoffs_project on app_link_handoffs (project_id);

-- The turns a hub started (which hub: the session's hub tools and reports go to it).
alter table app_link_turns add column link_id text not null default 'link' check (length(link_id) between 1 and 64);

-- Handed-off work, per hub: its own work ids and its own report numbers (1, 2, 3… per link), reported to that hub.
create table app_link_work_next (
  link_id text not null default 'link' check (length(link_id) between 1 and 64),
  work_id text not null check (length(work_id) between 1 and 200),
  hub_task_id text not null check (length(hub_task_id) between 1 and 200),
  project_id text not null check (length(project_id) between 1 and 200),
  session_id text not null check (length(session_id) between 1 and 200),
  title text not null check (length(title) between 1 and 300),
  goal text not null,
  state text not null check (state in ('working', 'verifying', 'reporting', 'reported')),
  turn_id text not null,
  attempts integer not null check (attempts >= 1),
  max_attempts integer not null check (max_attempts between 1 and 10),
  outcome text check (outcome in ('done', 'failed')),
  summary text,
  seq integer,
  decided_at timestamptz,
  report_tries integer not null default 0 check (report_tries >= 0),
  next_report_at timestamptz,
  last_report_error text,
  moved integer check (moved in (0, 1)),
  moved_reason text,
  reported_at timestamptz,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  primary key (link_id, work_id)
);
insert into app_link_work_next (link_id, work_id, hub_task_id, project_id, session_id, title, goal, state, turn_id,
    attempts, max_attempts, outcome, summary, seq, decided_at, report_tries, next_report_at, last_report_error, moved,
    moved_reason, reported_at, created_at, updated_at)
  select 'link', work_id, hub_task_id, project_id, session_id, title, goal, state, turn_id, attempts, max_attempts,
    outcome, summary, seq, decided_at, report_tries, next_report_at, last_report_error, moved, moved_reason,
    reported_at, created_at, updated_at
  from app_link_work;
drop table app_link_work;
alter table app_link_work_next rename to app_link_work;
create index app_link_work_state on app_link_work (state, next_report_at);
create unique index app_link_work_seq on app_link_work (link_id, seq);

-- P.9 publishes, per hub (a publish id is that hub's).
create table app_link_publishes_next (
  link_id text not null default 'link' check (length(link_id) between 1 and 64),
  publish_id text not null check (length(publish_id) between 1 and 200),
  project_id text not null check (length(project_id) between 1 and 200),
  title text not null check (length(title) between 1 and 200),
  state text not null check (state in ('building', 'delivered', 'failed')),
  phase text not null check (phase in ('building', 'zipping', 'sending', 'delivering', 'done')),
  pieces_sent integer not null check (pieces_sent >= 0),
  pieces_total integer not null check (pieces_total >= 0),
  build_id text,
  version integer,
  url text,
  code text,
  message text,
  reported_failure integer not null check (reported_failure in (0, 1)),
  started_at timestamptz not null,
  updated_at timestamptz not null,
  organizations text,
  primary key (link_id, publish_id)
);
insert into app_link_publishes_next (link_id, publish_id, project_id, title, state, phase, pieces_sent, pieces_total,
    build_id, version, url, code, message, reported_failure, started_at, updated_at, organizations)
  select 'link', publish_id, project_id, title, state, phase, pieces_sent, pieces_total, build_id, version, url, code,
    message, reported_failure, started_at, updated_at, organizations
  from app_link_publishes;
drop table app_link_publishes;
alter table app_link_publishes_next rename to app_link_publishes;
create index app_link_publishes_project on app_link_publishes (project_id, started_at);

-- P.14 hub imports, per hub (an import id is that hub's).
create table app_link_hub_imports_next (
  link_id text not null default 'link' check (length(link_id) between 1 and 64),
  import_id text not null check (length(import_id) between 1 and 200),
  local_import_id text not null check (length(local_import_id) between 1 and 200),
  name text not null check (length(name) between 1 and 200),
  state text not null check (state in ('fetching', 'imported', 'failed')),
  project_id text,
  reason text,
  reported integer not null check (reported in (0, 1)),
  started_at timestamptz not null,
  updated_at timestamptz not null,
  primary key (link_id, import_id)
);
insert into app_link_hub_imports_next (link_id, import_id, local_import_id, name, state, project_id, reason, reported,
    started_at, updated_at)
  select 'link', import_id, local_import_id, name, state, project_id, reason, reported, started_at, updated_at
  from app_link_hub_imports;
drop table app_link_hub_imports;
alter table app_link_hub_imports_next rename to app_link_hub_imports;

-- 2.3 hub cards: the hub that holds the proposal or the staged publish (a press asks that hub, and only it).
alter table app_link_hub_cards add column link_id text not null default 'link' check (length(link_id) between 1 and 64);
