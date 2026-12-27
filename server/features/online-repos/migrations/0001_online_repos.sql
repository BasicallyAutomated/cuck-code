-- A project's online repositories (GitHub or any https Git host): where it takes changes from and sends its own.
-- Only the connection is kept: how far apart the two are is read from the project's own repository each time.
-- No credential is stored here: `credential_secret` is the NAME of one of the project's secrets.

create table code_online_repos (
  id uuid primary key,
  project_id uuid not null references code_projects (id) on delete cascade,
  name text not null check (length(name) between 1 and 80),
  url text not null check (length(url) between 1 and 2000),
  branch text not null check (length(branch) between 1 and 200),
  credential_secret text check (length(credential_secret) between 1 and 128),
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null,
  checked_at timestamptz,
  unique (project_id, url, branch)
);
