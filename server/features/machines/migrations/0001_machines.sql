-- Paired machines (workers), their rules, leases and the tool audit (A3.1–A3.3; DESIGN.md § Architecture › Machines,
-- Leases). Server-wide, not a tenant's: the machines module reads them in the system scope, behind its own checks
-- (the owner, a server admin, or a rule in server mode; the machine's own ceiling in local mode, ./0004).
-- Plain SQL in the subset both dialects share (L.8): the same file runs on SQLite in local mode. Each counter id is
-- an `integer primary key` (SQLite's rowid, which counts by itself) that Postgres turns into a bigint identity.

-- One-time pairing codes. Only the code's SHA-256 is kept; a code is used at most once (used_at) and dies at
-- expires_at (10 minutes after it was made).
create table machine_pairing_codes (
  code_hash text primary key check (length(code_hash) = 64),
  owner_id uuid not null references users (id) on delete cascade,
  created_at timestamptz not null default (now()),
  expires_at timestamptz not null,
  used_at timestamptz,
  machine_id text
);
create index machine_pairing_codes_owner on machine_pairing_codes (owner_id);

create table machines (
  id text primary key check (length(id) between 3 and 60),
  owner_id uuid not null references users (id) on delete cascade,
  name text not null check (length(name) between 1 and 80),
  -- The device key: raw Ed25519 public key, base64url. Revoking deletes it (public_key null, revoked_at set).
  public_key text unique,
  os text not null,
  arch text not null,
  tool_host_version text not null,
  protocol text not null,
  tools jsonb not null default '[]',
  sandboxes boolean not null default false,
  gpu boolean not null default false,
  enforcement jsonb,
  fingerprint text not null,
  -- The machine runs on the server's own host (its fingerprint matches): a lease there is never Direct or Full.
  is_hub_host boolean not null default false,
  -- The owner's opt-in (off when paired): off, nobody gets a lease.
  worker_enabled boolean not null default false,
  paired_at timestamptz not null default (now()),
  connected_at timestamptz,
  last_seen_at timestamptz not null default (now()),
  revoked_at timestamptz,
  constraint machines_revoked_has_no_key check (revoked_at is null or public_key is null)
);
create index machines_owner on machines (owner_id);

-- Who may use a machine, and how far. Subjects: everyone on the server, an organisation's members, one person.
-- A grant gives up to its level; a deny takes its level and every level above it away, and DENY always wins.
create table machine_rules (
  id uuid primary key,
  machine_id text not null references machines (id) on delete cascade,
  subject_kind text not null check (subject_kind in ('everyone', 'org', 'user')),
  subject_id uuid,
  effect text not null check (effect in ('grant', 'deny')),
  level text not null check (level in ('sandbox', 'direct', 'full')),
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default (now()),
  constraint machine_rules_subject check ((subject_kind = 'everyone') = (subject_id is null))
);
create index machine_rules_machine on machine_rules (machine_id);

-- A lease: someone (or their agent session) using a machine at a level. The source of truth for the panel and the
-- kill switch; ending one closes its worker session, which stops every process the session started.
create table machine_leases (
  id uuid primary key,
  machine_id text not null references machines (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  level text not null check (level in ('sandbox', 'direct', 'full')),
  session_id text,
  purpose text not null check (length(purpose) between 1 and 200),
  root text not null,
  started_at timestamptz not null default (now()),
  ended_at timestamptz,
  end_reason text check (end_reason in ('done', 'killed', 'revoked', 'disconnected', 'error')),
  ended_by uuid references users (id) on delete set null
);
create index machine_leases_open on machine_leases (machine_id) where ended_at is null;

-- Every tool call on a lease: the tool and its target (a path, a program name), never contents or arguments.
create table machine_tool_audit (
  id integer primary key,
  lease_id uuid not null references machine_leases (id) on delete cascade,
  at timestamptz not null default (now()),
  tool text not null,
  target text,
  ok boolean
);
create index machine_tool_audit_lease on machine_tool_audit (lease_id, id);

-- What happened to a machine (paired, opted in or out, rules, leases, kill switch, revoked), oldest first.
create table machine_events (
  id integer primary key,
  machine_id text not null,
  at timestamptz not null default (now()),
  actor_id uuid,
  action text not null,
  details jsonb not null default '{}'
);
create index machine_events_machine on machine_events (machine_id, id);
