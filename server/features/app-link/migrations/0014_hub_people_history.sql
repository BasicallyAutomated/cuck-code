-- Accounts phase 5c, the owner's follow-up (2026-12-06; ../hub-people.ts › restoreHubPerson): the same hub paired again
-- knows its people again. Unpairing forgets a link's `hub_people`; this remembers, by the hub's ADDRESS (app_links.hub_url,
-- as pairing normalizes it) and its person id, which person of this app each hub person was (synced, created at the
-- welcome or linked), so the same address paired again under a new link id maps them back: no welcome, no second link.
-- Never across hub addresses. `unlinked`: the person (or an admin) removed that link on purpose; never re-attached
-- until they link again. Filled from today's rows. Local mode (SQLite); written in the shared subset.
create table hub_people_history (
  hub_url text not null check (length(hub_url) between 1 and 2000),
  subject text not null check (length(subject) between 1 and 200),
  user_id uuid not null references users (id) on delete cascade,
  origin text not null check (origin in ('created', 'linked', 'synced')),
  unlinked integer not null default 0 check (unlinked in (0, 1)),
  primary key (hub_url, subject)
);
create index hub_people_history_user on hub_people_history (user_id);
insert into hub_people_history (hub_url, subject, user_id, origin)
  select app_links.hub_url, hub_people.subject, hub_people.user_id, hub_people.origin
  from hub_people join app_links on app_links.id = hub_people.link_id;
