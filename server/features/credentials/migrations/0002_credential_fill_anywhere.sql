-- Credentials review fixes (2026-11-24): a placeholder is filled into an http request's HEADERS only, unless the
-- person turned on `fill_anywhere` for that credential (the address and the body too). A value in a body can be
-- published by the request itself (an issue, a gist, a comment) and one in an address lands in access logs.
--
-- One dialect: the app's own SQLite database (L.13 dropped the old hosted Postgres); written in the shared subset.

alter table credentials add column fill_anywhere boolean not null default false;
