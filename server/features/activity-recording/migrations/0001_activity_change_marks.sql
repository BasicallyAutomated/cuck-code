-- The change times a linked app measures lead time for changes from (C4d.2, the app part; ../changes.ts): each
-- commit the agent made, each lane merge it saw and each deploy it read, per project. One row per project and event,
-- ever (the id names the event: `commit:<sha>`, `merge:<lane>`, `deploy:<job>`), so the turn-end hook and the launch
-- sweep can both record the same turn. Local mode (SQLite); written in the shared subset, so Postgres reads it too.
-- Times are ISO text (`toISOString()`), so they compare in order as text.
create table activity_change_marks (
  id text not null check (length(id) between 1 and 300),
  project_id uuid not null references code_projects (id) on delete cascade,
  kind text not null check (kind in ('commit', 'merge', 'deploy')),
  ref text check (ref is null or length(ref) <= 300),
  at text not null check (length(at) between 20 and 40),
  primary key (project_id, id)
);
create index activity_change_marks_project on activity_change_marks (project_id, kind, at);
