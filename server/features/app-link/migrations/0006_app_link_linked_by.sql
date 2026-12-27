-- Credentials review fix (2026-11-24): the person who linked this app to the hub. The link belongs to the whole
-- install and the hub answers every signed call for the LINK's owner, so the hub's own credentials (organization API
-- keys, Data-vault passwords) may be used only by the app user who made the link: server/features/credentials/hub.ts.
-- A link made before this column (null) is refused for credentials until it is unlinked and made again.
alter table app_links add column linked_by_user_id text;
