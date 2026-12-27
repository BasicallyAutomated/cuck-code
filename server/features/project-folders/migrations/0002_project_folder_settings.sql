-- Project folders, part two (A1.21, A1.22, P.20; server/features/project-folders): three project settings.
--
--   outside_writes  local mode's grant to write outside the project folder (there is no permission system there: the
--                   one person decides per project). Every such write still needs a stated reason and is logged.
--   folder          the project's folder when it is not the default one: a path RELATIVE to the projects root (so it
--                   can never name a place outside it), null for the default `<scope>/<owner>/<project>`.
--   scratch         a Scratch project: made for a session started with no project, listed under "Scratch" until a
--                   person promotes it into a real project (its files and history kept).

alter table project_folder_settings add column outside_writes boolean not null default false;
alter table project_folder_settings add column folder text check (folder is null or length(folder) between 1 and 400);
alter table project_folder_settings add column scratch boolean not null default false;
