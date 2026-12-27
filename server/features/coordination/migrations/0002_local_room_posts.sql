-- The room's posts in local mode (SQLite; docs/architecture/local-mode.md § Storage): SQLite has no identity
-- columns, so `seq` is the table's AUTOINCREMENT key (a deleted seq is never handed out again, so a room's order and
-- its cursors never go back) and the post's id is a unique column. One connection serialises every write, so the
-- advisory lock Postgres takes per room is not needed (../room-repo.ts). Postgres records this file and runs nothing.
create table coordination_room_posts (
  seq integer primary key autoincrement,
  id uuid not null unique,
  room_key text not null,
  scope text not null check (scope in ('org', 'project')),
  org_id uuid references orgs (id) on delete cascade,
  project_id uuid references code_projects (id) on delete cascade,
  kind text not null check (kind in ('text', 'claim', 'allocation', 'need', 'block', 'handoff', 'release', 'notice')),
  author_kind text not null check (author_kind in ('person', 'agent', 'system')),
  author_name text not null check (char_length(author_name) <= 200),
  author_person_id uuid references users (id) on delete set null,
  author_session_id text,
  text text not null check (char_length(text) <= 4000),
  resource_kind text check (resource_kind in ('machine', 'path', 'resource')),
  resource_name text check (char_length(resource_name) <= 300),
  expires_at timestamptz,
  for_agent text,
  holder_session_id text,
  holder_person_id uuid references users (id) on delete set null,
  releases uuid,
  released_at timestamptz,
  at timestamptz not null,
  check ((scope = 'project') = (project_id is not null)),
  check (scope = 'project' or org_id is not null),
  check ((resource_kind is null) = (resource_name is null))
);
create index coordination_room_posts_room on coordination_room_posts (room_key, seq);
create index coordination_room_posts_holding on coordination_room_posts (org_id, resource_kind, resource_name)
  where released_at is null and kind in ('claim', 'allocation');
