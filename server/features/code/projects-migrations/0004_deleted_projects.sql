-- A deleted project's last known name. Its sessions and records go with it, but the AI spend ledger and the data trail
-- are history and stay, naming the project by id: the spend report reads this table to show that spend under the
-- project's name, marked deleted. No foreign keys: the row outlives the project and its organisation's rows alike.
create table code_deleted_projects (
  id uuid primary key,
  org_id uuid,
  name text not null,
  deleted_at timestamp with time zone not null
);
create index code_deleted_projects_org on code_deleted_projects (org_id);
