-- Accounts phase 5 (2026-12-01): every machine is ASSIGNED to the people who may see and use it. This app's
-- admins get every machine without a row; anyone else sees and uses only the machines assigned to them (and the
-- machine the app runs on at Sandbox at most, ../service.ts › levelOf). A row is a person's hold on a machine:
-- `manual` (an admin assigned it) or `stockyard` (the AutoHUB agent's Stockyard assignee, kept in step by the link
-- when its hub turned that on; it never touches a manual row). Both dialects (L.8).
create table machine_assignments (
  machine_id text not null references machines (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  origin text not null check (origin in ('manual', 'stockyard')),
  assigned_by text,
  assigned_at timestamptz not null,
  primary key (machine_id, user_id)
);
create index machine_assignments_user on machine_assignments (user_id);
