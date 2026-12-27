-- Accounts phase 5c, the owner's follow-up (2026-12-06; ../hub-directory.ts): a business keeps its organisation. Its
-- projects live there, so a business that leaves a hub's directory and comes back, or the same hub (the same address)
-- unpaired and paired again under a new link id, gets the SAME organisation back instead of a new one. Each row says
-- which organisation a business of the hub at `hub_url` (app_links.hub_url, as pairing normalizes it) was made as; it
-- outlives the link and the `hub_businesses` row. Keyed by the hub's address, never by the business id alone: another
-- address with the same business id is another deployment and never gets it. Local mode (SQLite); the shared subset.
create table hub_business_history (
  hub_url text not null check (length(hub_url) between 1 and 2000),
  business_id text not null check (length(business_id) between 1 and 200),
  org_id uuid not null unique references orgs (id) on delete cascade,
  primary key (hub_url, business_id)
);
insert into hub_business_history (hub_url, business_id, org_id)
  select app_links.hub_url, hub_businesses.business_id, hub_businesses.org_id
  from hub_businesses join app_links on app_links.id = hub_businesses.link_id;
