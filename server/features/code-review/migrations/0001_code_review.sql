-- The fresh-context diff reviewer's findings (A5.48; server/features/code-review; docs/architecture/code-review.md).
-- One `code_review_runs` row per review a turn's end asked for (who reviewed, at which threshold, how much diff), and
-- one `code_review_findings` row per finding it produced, with its fate: `returned` (it survived the refute pass and
-- went back to the coder), `refuted`, `unanchored` (its file or line was outside the change), `below-threshold`,
-- `capped` (past the refute pass's cap) or `repeated` (returned earlier in the turn and still there: the person
-- decides it, it is not sent back again; the run's `coder_note` keeps what the coder said when it stopped). A run's
-- `outcome` is `reviewed` or `no-diff` (files changed, but no diff of them to read), and `truncated` says the diff
-- was cut to fit. The
-- person's `decision` (`confirmed` or `dismissed`) on a finding is what the project's precision is counted from (its
-- latest decisions): under 80% the reviewer raises its own threshold (packages/agent-runtime/src/review/precision.ts).
--
-- Both dialects (L.7): the tables are in the shared subset. No row-level security of their own: a run belongs to a
-- session, and the routes read the project's rows only after the caller's own read of the project passed.

create table code_review_runs (
  id uuid primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  project_id uuid not null,
  session_id uuid not null references agent_sessions (id) on delete cascade,
  outcome text not null default 'reviewed',
  task text not null,
  model_id text,
  coder_note text,
  threshold text not null,
  diff_chars integer not null,
  truncated boolean not null default false,
  created_at timestamptz not null
);

create index code_review_runs_project on code_review_runs (org_id, project_id, created_at);

create table code_review_findings (
  id uuid primary key,
  run_id uuid not null references code_review_runs (id) on delete cascade,
  org_id uuid not null references orgs (id) on delete cascade,
  project_id uuid not null,
  session_id uuid not null,
  path text not null,
  line integer,
  severity text not null,
  failure text not null,
  fate text not null,
  reason text,
  decision text,
  decision_note text,
  decided_by uuid references users (id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null
);

create index code_review_findings_project on code_review_findings (org_id, project_id, created_at);
create index code_review_findings_open on code_review_findings (org_id, project_id, decision, fate);
