-- Readable project folders (L.14; server/features/project-folders/names.ts): a project lives at
-- `<projects root>/<its readable name>` (or `AutoHUB/<name>` when linked to AutoHUB), stored in
-- `project_folder_settings.folder`, and no two projects may name the same folder. Compared without case, as Windows
-- compares folder names (SQLite's lower() folds ASCII; the service compares the whole name without case first).
-- Projects made before L.14 keep a null folder (their old place) until the one-time move (./move.ts) rewrites it.

create unique index project_folder_settings_folder on project_folder_settings (lower(folder)) where folder is not null;
