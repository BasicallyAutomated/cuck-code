-- SSH targets (A6.1, A6.2; DESIGN § Phases 6, Network hardware without agents): routers, NAS and hypervisors that run
-- no agent, reached over SSH through a paired worker. Server-wide, read in the system scope behind the module's own
-- checks (the person who added it, a server admin, a rule), like the machines tables it leans on.
-- Plain SQL in the subset both dialects share (L.8): the same file runs on SQLite in local mode. Each counter id is an
-- `integer primary key` (SQLite's rowid, which counts by itself) that Postgres turns into a bigint identity; the
-- credential name's pattern is Postgres's check (`~`), and the service checks it on both (./targets.ts).
--
-- No credential is stored here: `credential_secret` is the NAME of one of the project's secrets (A3.14's store),
-- opened only at the moment a command is handed to the worker. The host key is the device's PUBLIC key, pinned.

create table ssh_targets (
  id uuid primary key,
  project_id uuid not null references code_projects (id) on delete cascade,
  owner_id uuid not null references users (id) on delete cascade,
  name text not null check (length(name) between 1 and 80),
  host text not null check (length(host) between 1 and 253),
  port integer not null check (port between 1 and 65535),
  username text not null check (length(username) between 1 and 32),
  -- The project secret holding the OpenSSH private key (by name; the value never comes here).
  credential_secret text not null check (length(credential_secret) between 1 and 128),
  host_key_type text not null,
  host_key_blob text not null,
  host_key_fingerprint text not null,
  -- The worker the device is reached through, and the folder on it a lease opens (one of its --root folders).
  via_machine_id text not null references machines (id) on delete cascade,
  via_root text not null,
  -- Command starts the owner counts as reads (`show`, `uptime`); everything else is a write.
  read_commands jsonb not null default '[]',
  created_at timestamptz not null default (now()),
  disabled_at timestamptz
);
create index ssh_targets_project on ssh_targets (project_id);
create index ssh_targets_owner on ssh_targets (owner_id);

create table ssh_target_rules (
  id uuid primary key,
  target_id uuid not null references ssh_targets (id) on delete cascade,
  subject_kind text not null check (subject_kind in ('everyone', 'org', 'user')),
  subject_id uuid,
  effect text not null check (effect in ('grant', 'deny')),
  level text not null check (level in ('read', 'write')),
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default (now()),
  constraint ssh_target_rules_subject check ((subject_kind = 'everyone') = (subject_id is null))
);
create index ssh_target_rules_target on ssh_target_rules (target_id);

-- A lease: one person (or their agent session) using a target at a level, for a while. It rides a Direct lease on
-- the worker (machine_lease_id), so the machines panel and its kill switch see and stop it too.
create table ssh_target_leases (
  id uuid primary key,
  target_id uuid not null references ssh_targets (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  level text not null check (level in ('read', 'write')),
  session_id text,
  purpose text not null check (length(purpose) between 1 and 200),
  machine_lease_id uuid references machine_leases (id) on delete set null,
  started_at timestamptz not null default (now()),
  expires_at timestamptz not null,
  ended_at timestamptz,
  end_reason text check (end_reason in ('done', 'killed', 'revoked', 'expired', 'error')),
  ended_by uuid references users (id) on delete set null
);
create index ssh_target_leases_open on ssh_target_leases (target_id) where ended_at is null;

-- Every command on a lease, written BEFORE it is sent: read or write, the program's name, never its arguments,
-- output or the credential. `outcome` is filled when it returns.
create table ssh_target_audit (
  id integer primary key,
  lease_id uuid not null references ssh_target_leases (id) on delete cascade,
  at timestamptz not null default (now()),
  class text not null check (class in ('read', 'write')),
  program text not null,
  outcome text check (outcome in ('ok', 'failed', 'host_key_mismatch', 'auth_failed', 'unreachable', 'killed', 'error'))
);
create index ssh_target_audit_lease on ssh_target_audit (lease_id, id);

-- What happened to a target (added, rules, leases, a host key that did not match, kill switch), oldest first.
create table ssh_target_events (
  id integer primary key,
  target_id uuid not null,
  at timestamptz not null default (now()),
  actor_id uuid,
  action text not null,
  details jsonb not null default '{}'
);
create index ssh_target_events_target on ssh_target_events (target_id, id);
