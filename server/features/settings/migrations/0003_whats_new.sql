-- What's new, read and unread, in the person's account (accounts phase 6; src/api/contract/help.ts › WhatsNewSettings):
-- the newest release whose notes they read (`seenVersion`) and the version What's new last opened for by itself
-- (`autoOpenedVersion`), so a release's notes open once per person whichever device they use. Empty until the first
-- record; each version only moves forwards.
alter table user_settings add column whats_new jsonb not null default '{}';
