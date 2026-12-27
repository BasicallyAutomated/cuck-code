-- Accounts phase 5b (2026-12-01): an AutoHUB admin may turn on, per deployment, that each of the hub's agents is
-- assigned here to the person its Stockyard item is assigned to (../stockyard.ts). It is the HUB's switch: the hub
-- says it on every `hubMachines` frame (`stockyardAutoAssign`, packages/sdk/src/hub/app-link/leases.ts) and this app
-- keeps what it last said, per link (0: off, the default and what a hub that does not say means). Local mode (SQLite);
-- written in the shared subset.
alter table app_link_settings add column stockyard_auto_assign integer not null default 0
  check (stockyard_auto_assign in (0, 1));
