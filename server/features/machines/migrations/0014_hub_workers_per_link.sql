-- Accounts phase 4b (2026-12-04): this app may be paired with several hubs (../../app-link/migrations/0010), and a
-- hub-linked worker is ONE hub's agent's: the same agent id at two hubs is two agents. A built-in worker's machine and a
-- hub-minted code name their hub's link (`autohub_link_id`, `app_links.id`) beside the agent id, so one hub's code, status
-- or pairing never reaches another hub's agent's machine. Every row of before is the first link's ('link'). Both
-- dialects (L.8).
alter table machines add column autohub_link_id text check (autohub_link_id is null or length(autohub_link_id) between 1 and 64);
update machines set autohub_link_id = 'link' where autohub_device_id is not null;
drop index machines_autohub_device;
create unique index machines_autohub_device on machines (autohub_link_id, autohub_device_id);
alter table machine_pairing_codes add column autohub_link_id text check (autohub_link_id is null or length(autohub_link_id) between 1 and 64);
update machine_pairing_codes set autohub_link_id = 'link' where autohub_device_id is not null;
