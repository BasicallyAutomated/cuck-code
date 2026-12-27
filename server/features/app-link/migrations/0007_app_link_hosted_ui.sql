-- Hub API 2.8 (capability `hostedUi`, ../hosted-ui.ts): the person's "Open this app inside AutoHUB" switch. On by
-- default (no row reads as on). Kept apart from `app_links`, so unlinking and linking again keeps the person's choice.
-- Local mode (SQLite); written in the shared subset, so Postgres reads it too.
create table app_link_settings (
  id text primary key check (id = 'settings'),
  hosted_ui integer not null check (hosted_ui in (0, 1))
);
