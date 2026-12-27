-- The web search provider, one row per organisation (a saved choice wins over the WEB_SEARCH_* environment; no row
-- means the environment decides, so existing installs behave as before). The Brave key is sealed (AES-256-GCM, AAD
-- `<org>/web-search/brave`) and never read back: only its hint. Both dialects: the shared SQL subset.
create table web_search_settings (
  org_id uuid primary key references orgs (id) on delete cascade,
  provider text not null check (provider in ('none', 'searxng', 'brave', 'autohub')),
  searxng_url text,
  brave_sealed text,
  brave_hint text,
  updated_by uuid references users (id) on delete set null,
  updated_at timestamptz not null
);
