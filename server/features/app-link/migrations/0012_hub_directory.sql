-- Accounts phase 5c (2026-12-01, details 2026-12-06; ../hub-directory.ts): the hub's directory (link 2.12,
-- `directory` frames). Each business of a paired hub is an organisation here, each of its people an account, each
-- added to the organisations of the businesses they are in. Local mode (SQLite); written in the shared subset (a table
-- is rebuilt where SQLite cannot change a check).

-- A hub person's row may now be made by the directory itself (`synced`: a password-less account made for them before
-- their first visit), besides the welcome's `created` and `linked`.
create table hub_people_next (
  link_id text not null check (length(link_id) between 1 and 64),
  subject text not null check (length(subject) between 1 and 200),
  user_id uuid not null references users (id),
  origin text not null check (origin in ('created', 'linked', 'synced')),
  linked_at timestamptz not null default (now()),
  primary key (link_id, subject),
  unique (link_id, user_id)
);
insert into hub_people_next (link_id, subject, user_id, origin, linked_at)
  select link_id, subject, user_id, origin, linked_at from hub_people;
drop table hub_people;
alter table hub_people_next rename to hub_people;
create index hub_people_user on hub_people (user_id);

-- Which organisation each business of a hub is: one each, never shared (`org_id` unique), made by the directory. The
-- row goes when the business leaves the directory or the hub is unpaired; the organisation stays (an ordinary one).
-- While the row is there the organisation is the hub's to name and to delete: its `name` is the business's at the hub
-- (the organisation's is that name cut to 80 characters), and an organisation it names cannot be deleted.
create table hub_businesses (
  link_id text not null check (length(link_id) between 1 and 64),
  business_id text not null check (length(business_id) between 1 and 200),
  org_id uuid not null unique references orgs (id),
  name text not null check (length(name) <= 200),
  primary key (link_id, business_id)
);

-- The memberships a hub gave (the archive's side-table design): a membership in `org_members` with a row here is the
-- hub's (it joins, changes its role and ends it); any other membership is manual and the directory never touches it.
-- A membership removed by hand takes its row with it.
create table hub_memberships (
  link_id text not null check (length(link_id) between 1 and 64),
  business_id text not null check (length(business_id) between 1 and 200),
  org_id uuid not null,
  user_id uuid not null,
  primary key (org_id, user_id),
  foreign key (org_id, user_id) references org_members (org_id, user_id) on delete cascade
);
create index hub_memberships_link on hub_memberships (link_id, business_id);
create index hub_memberships_user on hub_memberships (user_id);
