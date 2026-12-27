-- Previews and published builds (DESIGN § Hosting browser projects as Front Pages; ledger A2c.1, A2c.3, A2c.4, A2c.5).
-- Server-wide rows, not a tenant's: a public page is opened by people with no session at all, so only the previews
-- module reads these, in the system scope, after its own access decision (server/features/previews/access.ts).
-- Ids are UUIDs as text; times with a time zone. Plain SQL in the subset both dialects share.

-- A project's live preview: the port its dev server listens on inside the sandbox, and how to start it when woken.
create table preview_live (
  project_id text primary key,
  port integer not null check (port between 1024 and 65535),
  -- JSON array of argv strings, or null (the preview only proxies; someone starts the server in a terminal).
  command text,
  share_mode text not null default 'private' check (share_mode in ('private', 'people', 'password', 'public')),
  password_hash text,
  updated_by text not null,
  updated_at timestamp with time zone not null default current_timestamp
);

-- A published page: its project, which version a new visit gets, how it is shared, its game server.
create table preview_pages (
  id text primary key,
  project_id text not null,
  name text not null check (char_length(name) between 1 and 80),
  current_version integer,
  share_mode text not null default 'private' check (share_mode in ('private', 'people', 'password', 'public')),
  password_hash text,
  mp_command text,
  mp_port integer check (mp_port is null or mp_port between 1024 and 65535),
  mp_max_players integer check (mp_max_players is null or mp_max_players between 1 and 64),
  mp_time_seconds integer check (mp_time_seconds is null or mp_time_seconds between 5 and 86400),
  created_by text not null,
  created_at timestamp with time zone not null default current_timestamp,
  updated_at timestamp with time zone not null default current_timestamp
);

create index preview_pages_project on preview_pages (project_id);

-- Each published version: immutable once written (rollback only moves current_version).
create table preview_versions (
  page_id text not null references preview_pages (id) on delete cascade,
  version integer not null check (version >= 1),
  bytes bigint not null,
  files integer not null,
  note text,
  -- The works-as-a-page check's answer at publish time (JSON).
  check_json text not null,
  created_by text not null,
  created_at timestamp with time zone not null default current_timestamp,
  primary key (page_id, version)
);

-- The named people of a share (target: a project's live preview, or a page).
create table preview_people (
  target_kind text not null check (target_kind in ('live', 'page')),
  target_id text not null,
  user_id text not null,
  primary key (target_kind, target_id, user_id)
);

-- What the storage shim saved, per page and per viewer (a user id, or the anonymous viewer of a capability).
create table preview_storage (
  page_id text not null references preview_pages (id) on delete cascade,
  viewer text not null,
  data text not null,
  bytes integer not null,
  updated_at timestamp with time zone not null default current_timestamp,
  primary key (page_id, viewer)
);
