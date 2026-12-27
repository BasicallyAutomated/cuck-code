-- Integrations and plugins (src/api/contract/integrations.ts; docs/recipes/publish-an-integration.md).
--
-- The DIRECTORY is global content, not a tenant's: one catalog every organisation sees, which the operator fills
-- (the demo seed does; a production deployment inserts its own entries, or syncs them from a marketplace). Tenants
-- may read it and nothing else. An entry is either a `service` (an outside product acting through the public API with
-- the scopes the person grants) or a `plugin` (code that runs in the apps sandbox with the permissions its manifest
-- declares; the manifest is checked with the contract's own validator before an entry is written).
--
-- INSTALLATIONS are a person's own inside an organisation: the grant they consented to (exactly the integration's
-- scopes), their settings, and for a plugin whether it is switched on. A plugin's own key-value storage is per plugin
-- and person, within the contract's quotas.
--
-- Both dialects (L.7): SQLite takes the `text[]` columns as declared types and stores the list as JSON text
-- (../repo.ts › scopesOf reads either); `->>` reads JSON on both. Grants and row-level security are Postgres's.

create table integration_catalog (
  id text primary key,
  kind text not null check (kind in ('service', 'plugin')),
  name text not null,
  summary text not null,
  description text not null,
  category text not null check (category in ('communication', 'productivity', 'developer', 'files', 'sales', 'analytics')),
  -- { name, verified, url }
  publisher jsonb not null,
  -- A service's scopes (empty for a plugin).
  scopes text[] not null default '{}',
  -- A plugin's manifest (null for a service).
  plugin jsonb,
  -- The settings it asks for after install (the contract's IntegrationConfigField[]).
  config_fields jsonb not null default '[]',
  -- A plugin's code: one script run in the sandbox after the plugin runtime.
  bundle_source text,
  created_at timestamptz not null,
  check ((kind = 'plugin') = (plugin is not null))
);
-- A plugin's manifest id is unique in the directory (the plugin endpoints address it).
create unique index integration_catalog_plugin_id on integration_catalog ((plugin ->> 'id')) where plugin is not null;

create table integration_installs (
  org_id uuid not null references orgs (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  integration_id text not null references integration_catalog (id) on delete cascade,
  installed_at timestamptz not null,
  granted_scopes text[] not null default '{}',
  config jsonb not null default '{}',
  -- `needs_attention`: its settings are incomplete, or a service lost access (an operator or the service sets it).
  status text not null default 'active' check (status in ('active', 'needs_attention')),
  -- A plugin only: switched on.
  plugin_enabled boolean not null default true,
  primary key (org_id, user_id, integration_id)
);

create table plugin_storage (
  org_id uuid not null references orgs (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  plugin_id text not null,
  key text not null check (length(key) between 1 and 200),
  value text not null,
  primary key (org_id, user_id, plugin_id, key)
);
