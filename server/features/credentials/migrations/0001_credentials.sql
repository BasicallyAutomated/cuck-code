-- Credentials (2026-11-24): the person's API keys, logins, SSH keys, secrets and sets of environment variables,
-- which agents use BY NAME (a placeholder) and never see (docs/architecture/credentials.md).
--
-- `sealed` holds every field's value as ONE sealed JSON object (AES-256-GCM under the app secret's `credential-store`
-- key, server/features/credentials/sealing.ts; the row's id as the AAD, so a ciphertext moved onto another row fails to
-- open). Only the delivery path (server/features/credentials/broker.ts) opens it, for the one tool call that uses it.
-- What a read answers is kept beside it in the clear on purpose: `fields` (each field's key, whether it is secret and
-- present, a long secret's last four characters, a username) and `fingerprint` (an HMAC of the value under the same key,
-- 12 hex, never a plain hash: a password's plain hash could be guessed offline).
--
-- A credential linked from the AutoHUB (`source = 'hub'`) holds no value here (`sealed` null): it is asked for over the
-- link at the moment of use and held in memory for that call only.
--
-- One dialect: the app's own SQLite database (L.13 dropped the old hosted Postgres).

create table credentials (
  id uuid primary key default (gen_random_uuid()),
  user_id uuid not null references users (id) on delete cascade,
  name text not null check (length(name) between 2 and 64),
  type text not null check (type in ('api_key', 'login', 'ssh_key', 'secret', 'env_set')),
  description text not null default '' check (length(description) <= 300),
  source text not null default 'app' check (source in ('app', 'hub')),
  hub_credential_id text check (hub_credential_id is null or length(hub_credential_id) <= 200),
  sealed text,
  fields jsonb not null default '[]',
  fingerprint text check (fingerprint is null or length(fingerprint) = 12),
  -- The rules: null project_ids = every project; tools ⊆ exec/http/browser; hosts for http; trusted = no first-use card.
  project_ids jsonb,
  tools jsonb not null default '[]',
  hosts jsonb not null default '[]',
  trusted boolean not null default false,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  last_used_at timestamptz,
  check ((source = 'app') = (sealed is not null)),
  check ((source = 'hub') = (hub_credential_id is not null))
);
create unique index credentials_user_name on credentials (user_id, name);

-- Every use (and every refused one): who, which tool, which host, in which session. Never a value.
create table credential_uses (
  id uuid primary key default (gen_random_uuid()),
  credential_id uuid not null references credentials (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  session_id text check (session_id is null or length(session_id) <= 200),
  project_id text check (project_id is null or length(project_id) <= 200),
  tool text not null check (tool in ('exec', 'http', 'browser')),
  host text check (host is null or length(host) <= 300),
  outcome text not null check (outcome in ('used', 'refused', 'declined', 'failed')),
  detail text not null default '' check (length(detail) <= 500),
  at timestamptz not null
);
create index credential_uses_by_credential on credential_uses (credential_id, at);
