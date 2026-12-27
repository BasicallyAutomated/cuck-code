-- MCP server credentials and sign-in (2026-11-21, decisions D9 and D10; src/api/contract/mcp-servers.ts §
-- credentials and sign-in). Every value is SEALED (AES-256-GCM under the app secret's own key for these rows,
-- server/core/secrets/seal.ts and app-keys.ts; the row's id and name as the AAD) and selected only by the service's
-- delivery path: to a stdio server's environment, an HTTP server's headers, or the token endpoint. No read the API
-- answers, no log, no transcript and no model input holds a value: names, states and timestamps only.
--
--   code_mcp_servers.env            stdio: [{ name, secret }]   environment variables given a secret's value
--   code_mcp_servers.headers        http:  [{ name, template }] header templates naming secrets as {{secret:NAME}}
--   code_mcp_servers.oauth_client   http:  { clientId, scopes } a client registered by hand (its secret is sealed in
--                                          oauth_client_secret); null: dynamic registration (RFC 7591)
--   code_mcp_secrets                an entry's secrets; whose they are follows the entry's level (hub, organisation,
--                                   personal), written by whoever may change the entry
--   code_mcp_oauth_tokens           an entry's OAuth tokens: per PERSON for a personal or hub entry, per ORGANISATION for
--                                   an organisation entry; with the dynamically registered client and what discovery
--                                   found (issuer, the protected resource), refreshed before a call and once on a 401
--   code_mcp_oauth_flows            sign-ins under way: the `state`'s SHA-256, the PKCE verifier (sealed), the redirect
--                                   and the resource; ten minutes, one use (the callback deletes the row either way)

alter table code_mcp_servers add column env jsonb not null default '[]';
alter table code_mcp_servers add column headers jsonb not null default '[]';
alter table code_mcp_servers add column oauth_client jsonb;
alter table code_mcp_servers add column oauth_client_secret text;

create table code_mcp_secrets (
  id uuid primary key default (gen_random_uuid()),
  server_id uuid not null references code_mcp_servers (id) on delete cascade,
  -- The service checks the pattern (MCP_SECRET_NAME_PATTERN): upper-case letters, digits and `_`.
  name text not null check (length(name) between 1 and 64),
  -- `v1.<iv>.<ciphertext+tag>`. Never selected by anything but the delivery path. No hint and no length are kept.
  sealed text not null,
  created_by uuid references users (id) on delete set null,
  updated_by uuid references users (id) on delete set null,
  created_at timestamptz not null default (now()),
  updated_at timestamptz not null default (now()),
  unique (server_id, name)
);

create table code_mcp_oauth_tokens (
  id uuid primary key default (gen_random_uuid()),
  server_id uuid not null references code_mcp_servers (id) on delete cascade,
  owner_kind text not null check (owner_kind in ('person', 'org')),
  user_id uuid references users (id) on delete cascade,
  org_id uuid references orgs (id) on delete cascade,
  status text not null check (status in ('connected', 'expired', 'needs_sign_in', 'error')),
  access_token text,
  refresh_token text,
  token_type text check (token_type is null or length(token_type) <= 40),
  scopes jsonb not null default '[]',
  expires_at timestamptz,
  -- What discovery found: the authorization server's issuer and the protected resource (RFC 9728 / 8707).
  issuer text check (issuer is null or length(issuer) <= 2000),
  resource text check (resource is null or length(resource) <= 2000),
  -- The client used: dynamically registered here (its id, and its secret sealed) or the entry's hand-registered one.
  registration text check (registration is null or registration in ('dynamic', 'preregistered')),
  client_id text check (client_id is null or length(client_id) <= 500),
  client_secret text,
  error text check (error is null or length(error) <= 2000),
  connected_at timestamptz,
  updated_at timestamptz not null default (now()),
  check ((owner_kind = 'person') = (user_id is not null)),
  check ((owner_kind = 'org') = (org_id is not null))
);
create unique index code_mcp_oauth_tokens_owner
  on code_mcp_oauth_tokens (server_id, owner_kind, coalesce(user_id, ''), coalesce(org_id, ''));

create table code_mcp_oauth_flows (
  state_hash text primary key check (length(state_hash) = 64),
  server_id uuid not null references code_mcp_servers (id) on delete cascade,
  owner_kind text not null check (owner_kind in ('person', 'org')),
  user_id uuid not null references users (id) on delete cascade,
  org_id uuid references orgs (id) on delete cascade,
  code_verifier text not null,
  redirect_uri text not null check (length(redirect_uri) <= 2000),
  resource text check (resource is null or length(resource) <= 2000),
  issuer text check (issuer is null or length(issuer) <= 2000),
  client_id text check (client_id is null or length(client_id) <= 500),
  return_to text check (return_to is null or length(return_to) <= 2000),
  created_at timestamptz not null default (now()),
  expires_at timestamptz not null
);
create index code_mcp_oauth_flows_expiry on code_mcp_oauth_flows (expires_at);
