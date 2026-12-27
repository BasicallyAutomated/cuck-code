-- Missing-tool reports (A5.14; DESIGN § Harness ideas 19): the tools agents needed and did not have.
--
-- One row per (person, gap): the same gap reported again, in one session or many, is the same row with a higher
-- count; two people asking for the same thing are two rows (that is the demand signal). A gap's identity is its
-- fingerprint (server/features/capability-gaps/rules.ts) over the REDACTED text, which is all that is ever stored.
-- Written only by the report path and the weekly job, on the system handle (./service.ts); an admin reads the rows of
-- their own organisation through row-level security (no organisation: a server admin's), and the endpoint narrows to
-- `members.manage` on top. Nothing reads these as business truth: it is a backlog to decide what to build next.
--
-- Both dialects (L.7): in local mode the one person reads their own reports, and the weekly summary is an in-app
-- notification to them. Row-level security is Postgres's.

create table capability_gaps (
  id uuid primary key default (gen_random_uuid()),
  -- The organisation of the session that reported it; null for a personal or server project.
  org_id uuid references orgs (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  fingerprint text not null check (length(fingerprint) = 64),
  wanted text not null check (length(wanted) between 1 and 400),
  blocked_by text not null check (length(blocked_by) between 1 and 600),
  report_count integer not null default 1 check (report_count >= 1),
  first_seen_at timestamptz not null,
  last_seen_at timestamptz not null,
  last_session_id text
);
create unique index capability_gaps_person_gap on capability_gaps (user_id, fingerprint);
create index capability_gaps_org_seen on capability_gaps (org_id, last_seen_at desc);
create index capability_gaps_person_day on capability_gaps (user_id, first_seen_at);

create table capability_gap_summaries (
  id uuid primary key default (gen_random_uuid()),
  -- The organisation id as text, or 'server' for gaps with no organisation.
  scope text not null,
  org_id uuid references orgs (id) on delete cascade,
  -- The Monday (UTC) the summary was made; it covers the seven days before it.
  week_start date not null,
  distinct_gaps integer not null,
  new_gaps integer not null,
  people integer not null,
  reports integer not null,
  -- The five most reported: [{ wanted, reports, people }].
  top jsonb not null,
  created_at timestamptz not null,
  unique (scope, week_start)
);
