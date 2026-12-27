-- Project areas (cc/areas, 2026-11-21; src/api/contract/areas.ts › ProjectArea): a monorepo stays ONE project,
-- and each sub-project (plugins/<game>, apps/*, packages/*) is an AREA of it, a root-relative folder with its own memory
-- scope and instructions. Suggested by `detectAreas` (packages/agent-runtime/src/areas), confirmed or ignored by a
-- person, or added by hand. `path` is root-relative POSIX (`plugins/tabletop`: no leading or trailing slash, no `.` or
-- `..` segment) and unique per project. `promoted_project_id` names the project the area was promoted to (linked in
-- place, same checkout); the area then stops scoping this one.
create table code_project_areas (
  id uuid primary key default (gen_random_uuid()),
  project_id uuid not null references code_projects (id) on delete cascade,
  path text not null check (
    length(path) between 1 and 400
    and substr(path, 1, 1) <> '/'
    and substr(path, -1, 1) <> '/'
    and path not like '%\%' escape '!'
    and ('/' || path || '/') not like '%/./%'
    and ('/' || path || '/') not like '%/../%'
  ),
  name text not null check (length(name) between 1 and 200),
  kind text not null check (kind in ('app', 'package', 'plugin', 'service', 'other')),
  status text not null default 'suggested' check (status in ('suggested', 'confirmed', 'ignored')),
  source text not null check (source in ('workspace', 'manifest', 'manual')),
  promoted_project_id uuid references code_projects (id) on delete set null,
  created_at timestamptz not null default (now()),
  unique (project_id, path)
);
create index code_project_areas_promoted on code_project_areas (promoted_project_id) where promoted_project_id is not null;
