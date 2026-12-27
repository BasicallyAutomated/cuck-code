-- The LAN page's sign-ins (server/core/lan/sessions.ts): one row per browser, phone or linked desktop window signed in
-- to the page with its password, so a restart of the app keeps them signed in. Only the SHA-256 of the cookie's token
-- is stored, never the token. A sign-in lasts 30 days from `created_at` (`expires_at`, it does not slide); the
-- gateway deletes an expired row when it sees one, and the module's housekeeping deletes the rest. A password set,
-- changed or removed, the page turned off, and plain HTTP turned on or off, delete them all
-- (server/core/lan/controller.ts).

create table lan_sessions (
  token_hash text primary key check (length(token_hash) = 64),
  created_at timestamptz not null,
  last_used_at timestamptz not null,
  expires_at timestamptz not null
);
create index lan_sessions_expires on lan_sessions (expires_at);
create index lan_sessions_created on lan_sessions (created_at);
