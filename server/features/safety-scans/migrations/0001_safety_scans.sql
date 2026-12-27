-- Safety scans (A4b.8; DESIGN § Further ideas › Filling gaps 7): the secret scan, the dependency advisory scan (offline,
-- from the lockfile, against the advisories imported here) and licence classes, on commits and imports.
--
--   safety_policies     an organisation's policy (what blocks, what warns); no row: the default (./policy.ts)
--   safety_advisories   the offline advisory database, imported from OSV files (./advisories.ts): reference data, no
--                       tenant, readable by everyone signed in
--   safety_advisory_db  one row: when the database was last imported and how many advisories it holds
--   safety_scans        every scan's verdict and findings. A finding names the file, the line and the rule, never the
--                       secret itself.
--
-- Both dialects (L.7): local mode's one organisation keeps its policy and scans here too. Row-level security is
-- Postgres's.

create table safety_policies (
  org_id uuid primary key references orgs (id) on delete cascade,
  policy jsonb not null,
  set_by uuid references users (id) on delete set null,
  set_at timestamptz not null
);

create table safety_advisories (
  ecosystem text not null,
  package text not null,
  id text not null,
  severity text not null check (severity in ('low', 'moderate', 'high', 'critical')),
  summary text not null default '',
  -- [{ introduced, fixed | null, lastAffected | null }]
  ranges jsonb not null default '[]',
  -- Exact affected versions, when the advisory lists them.
  versions jsonb not null default '[]',
  primary key (ecosystem, package, id)
);

create table safety_advisory_db (
  id integer primary key check (id = 1),
  imported_at timestamptz not null,
  advisories integer not null
);

create table safety_scans (
  id uuid primary key,
  org_id uuid references orgs (id) on delete cascade,
  project_id uuid not null,
  trigger text not null check (trigger in ('commit', 'import', 'manual')),
  verdict text not null check (verdict in ('pass', 'warn', 'block')),
  findings jsonb not null default '[]',
  files_scanned integer not null default 0,
  packages_scanned integer not null default 0,
  advisory_db_at timestamptz,
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null
);
create index safety_scans_org on safety_scans (org_id, created_at desc);
create index safety_scans_project on safety_scans (project_id, created_at desc);
