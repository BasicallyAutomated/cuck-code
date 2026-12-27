-- The dependency watch's offers (A5.12; server/features/dependency-watch): one row per set of upgrades it opened a
-- branch for (`plan_key`: the project and each package@version), `offered` once the branch passed the project's
-- definition of done, `held` with the reason when it did not. The unique key is what keeps a set from being opened
-- twice. The watch itself runs on a schedule of kind `dependency_watch` (../schedules).
--
-- Both dialects (the shared subset). An offer is its person's: the policy matches `user_id` only.

create table code_dependency_offers (
  id uuid primary key,
  user_id uuid not null references users (id) on delete cascade,
  project_id uuid not null references code_projects (id) on delete cascade,
  plan_key text not null,
  branch text not null,
  state text not null check (state in ('offered', 'held')),
  -- The contract's CodeDependencyChange list.
  changes jsonb not null,
  message text,
  definition_version integer,
  created_at timestamptz not null,
  unique (project_id, plan_key)
);
create index code_dependency_offers_project on code_dependency_offers (user_id, project_id, created_at desc);
