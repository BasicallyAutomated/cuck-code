-- Folders linked to projects, and Claude Code transcripts a run names itself (cc/areas-link, 2026-11-21: a
-- monorepo stays ONE project; a subfolder, a worktree or a promoted area resolves by the link resolver,
-- `@cuckcode/agent-runtime/areas` › `resolveFolderLink`).
--
-- code_folder_links: a folder of the person's machine linked to a project (an absolute real path): a checkout worked
-- on in place, or a promoted area's folder inside one. One project per folder; linking it again moves it.
create table code_folder_links (
  id uuid primary key default (gen_random_uuid()),
  user_id uuid not null references users (id) on delete cascade,
  project_id uuid not null references code_projects (id) on delete cascade,
  folder text not null check (length(folder) between 1 and 4096),
  created_at timestamptz not null default (now()),
  unique (user_id, folder)
);
create index code_folder_links_project on code_folder_links (project_id);

-- engine_claude_transcripts is rebuilt (SQLite cannot relax a NOT NULL or change a check):
--  - `account_id` may be null: a transcript a run registered (its SessionStart hook) can live outside every Claude
--    account folder of this app (a plain `claude` run in a linked checkout, with the person's consent per project);
--  - `origin` gains `registered`: the project is known (the hook resolved it), the session is made with its first
--    finished turn;
--  - `cwd`: where Claude Code ran. An `unmatched` row keeps it so it is looked at again when a project or a link is
--    made (it then becomes `registered`, read from the start); a session keeps it so `--resume` reopens it there;
--  - `focus_path` / `area_id`: the run's folder relative to the project's root and its confirmed area.
create table engine_claude_transcripts_next (
  path text primary key check (length(path) between 1 and 4096),
  user_id uuid not null references users (id) on delete cascade,
  account_id uuid references ai_accounts (id) on delete cascade,
  engine_session_id text not null check (length(engine_session_id) between 1 and 200),
  session_id uuid references agent_sessions (id) on delete set null,
  project_id text check (project_id is null or length(project_id) between 1 and 80),
  origin text not null check (origin in ('app', 'terminal', 'unmatched', 'registered')),
  byte_offset integer not null check (byte_offset >= 0),
  updated_at timestamptz not null,
  cwd text check (cwd is null or length(cwd) between 1 and 4096),
  focus_path text check (focus_path is null or length(focus_path) between 1 and 400),
  area_id uuid references code_project_areas (id) on delete set null
);
insert into engine_claude_transcripts_next
  (path, user_id, account_id, engine_session_id, session_id, project_id, origin, byte_offset, updated_at)
  select path, user_id, account_id, engine_session_id, session_id, project_id, origin, byte_offset, updated_at
  from engine_claude_transcripts;
drop table engine_claude_transcripts;
alter table engine_claude_transcripts_next rename to engine_claude_transcripts;
create index engine_claude_transcripts_session on engine_claude_transcripts (session_id);
create index engine_claude_transcripts_pending on engine_claude_transcripts (user_id, origin);
