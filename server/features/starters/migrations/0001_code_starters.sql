-- Starters (A5.8; server/features/starters): templates a code project is started from, at three levels. The hub's own
-- built-in starters are not rows (server/features/starters/hub.ts); a hub starter here is one a server admin published.
-- A starter's files and tags are stored whole as JSON (at most 200 files, 2 MB in all: ./types.ts).

create table code_starters (
  id uuid primary key,
  level text not null check (level in ('hub', 'org', 'personal')),
  kind text not null check (kind in ('project', 'automation', 'front-page')),
  org_id uuid references orgs (id) on delete cascade,
  owner_user_id uuid references users (id) on delete cascade,
  title text not null,
  description text not null default '',
  instructions text not null default '',
  files jsonb not null,
  tags jsonb not null,
  published_by uuid references users (id) on delete set null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  check (
    (level = 'hub' and org_id is null and owner_user_id is null)
    or (level = 'org' and org_id is not null and owner_user_id is null)
    or (level = 'personal' and owner_user_id is not null and org_id is null)
  )
);
create index code_starters_org on code_starters (org_id) where org_id is not null;
create index code_starters_owner on code_starters (owner_user_id) where owner_user_id is not null;
