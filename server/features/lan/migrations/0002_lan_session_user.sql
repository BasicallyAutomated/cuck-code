-- Who signed in (accounts plan, phase 1): once first-run onboarding has made the app's admin, the LAN page signs
-- in by account (email and the account's password, server/core/lan/gateway.ts) and keeps the account's user id here.
-- A row made with the page's shared password (before onboarding) has none, and the page no longer accepts it once
-- it signs in by account. A plain id, no foreign key: the users table is another module's.
alter table lan_sessions add column user_id uuid;
