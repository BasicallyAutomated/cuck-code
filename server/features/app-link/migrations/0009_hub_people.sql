-- Accounts phase 4a (2026-12-04; ../hub-people.ts): which person of this app each AutoHUB person is. From link
-- 2.11 the hub vouches for the person it signed in on every page tunnel it opens (`viewer.subject`, their id at that
-- hub); a row here makes that hub person this app's `user_id` inside AutoHUB. A row is made only by an explicit choice
-- of theirs at the welcome (`origin`: a new account made for them, or an existing one they proved with its password),
-- never by an email matching. One row per link and hub person, and one hub person per app person on a link; an app
-- person may be linked on several links (accounts phase 4b adds links: today there is one, `app_links.id` 'link').
-- Unlinking the app from its hub forgets the rows of that link (../repo.ts › wipeLink). Local mode (SQLite); written
-- in the shared subset.
create table hub_people (
  link_id text not null check (length(link_id) between 1 and 64),
  subject text not null check (length(subject) between 1 and 200),
  user_id uuid not null references users (id),
  origin text not null check (origin in ('created', 'linked')),
  linked_at timestamptz not null default (now()),
  primary key (link_id, subject),
  unique (link_id, user_id)
);
create index hub_people_user on hub_people (user_id);
