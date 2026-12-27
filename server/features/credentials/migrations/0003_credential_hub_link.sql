-- Accounts phase 4b (2026-12-04): this
-- app may be paired with several hubs (../../app-link/migrations/0010), and a credential linked from AutoHUB is the one
-- hub's that shared it: `hub_link_id` names its link (`app_links.id`), so its value is asked of that hub, and only of it
-- (../hub.ts). Every hub credential linked before this came from the first link ('link'). One dialect: the app's own
-- SQLite database; written in the shared subset.
alter table credentials add column hub_link_id text check (hub_link_id is null or length(hub_link_id) between 1 and 64);
update credentials set hub_link_id = 'link' where source = 'hub';
