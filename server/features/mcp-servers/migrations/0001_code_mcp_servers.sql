-- MCP servers (A5.3, tool tier 3; DESIGN § One agent runtime › tier 3): outside MCP servers a code session may use.
--
--   code_mcp_servers          the REGISTRY of known servers, at three levels:
--                               'hub'       the whole server's (written with `server.manage`, on the system handle)
--                               'org'       an organisation's (org_id set; written with `org.manage`)
--                               'personal'  a person's own (owner_id set; only they see it)
--   code_mcp_allowlist        an organisation's ALLOWLIST: the hub or organisation entries its projects may use
--   code_mcp_project_servers  a project's ENABLED servers (written by whoever manages the project)
--
-- Row-level security keeps each level to the people who may see it: hub entries to everyone signed in, an
-- organisation's to its current members, a person's to that person. Another organisation's entries and allowlist are
-- not readable at all. A tenant can never write a hub entry. The service narrows writes further (./rules.ts), and the
-- session resolver re-checks the allowlist on every tool call.

create table code_mcp_servers (
  id uuid primary key default (gen_random_uuid()),
  level text not null check (level in ('hub', 'org', 'personal')),
  org_id uuid references orgs (id) on delete cascade,
  owner_id uuid references users (id) on delete cascade,
  name text not null check (length(name) <= 48),
  title text not null check (length(title) between 1 and 120),
  description text not null default '' check (length(description) <= 2000),
  transport text not null check (transport in ('stdio', 'http')),
  command text check (command is null or length(command) <= 200),
  args jsonb not null default '[]',
  url text check (url is null or length(url) <= 2000),
  -- Host patterns the server may reach through the egress proxy (the runner's grammar).
  hosts jsonb not null default '[]',
  -- Tools the person who registered it named read-only (never the server's own claim).
  read_only_tools jsonb not null default '[]',
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  check ((level = 'org') = (org_id is not null)),
  check ((level = 'personal') = (owner_id is not null)),
  check ((transport = 'stdio') = (command is not null)),
  check ((transport = 'http') = (url is not null))
);
create unique index code_mcp_servers_hub_name on code_mcp_servers (name) where level = 'hub';
create unique index code_mcp_servers_org_name on code_mcp_servers (org_id, name) where level = 'org';
create unique index code_mcp_servers_personal_name on code_mcp_servers (owner_id, name) where level = 'personal';

create table code_mcp_allowlist (
  org_id uuid not null references orgs (id) on delete cascade,
  server_id uuid not null references code_mcp_servers (id) on delete cascade,
  added_by uuid references users (id) on delete set null,
  added_at timestamptz not null,
  primary key (org_id, server_id)
);

create table code_mcp_project_servers (
  project_id uuid not null references code_projects (id) on delete cascade,
  server_id uuid not null references code_mcp_servers (id) on delete cascade,
  enabled_by uuid references users (id) on delete set null,
  enabled_at timestamptz not null,
  primary key (project_id, server_id)
);
create index code_mcp_project_servers_server on code_mcp_project_servers (server_id);
