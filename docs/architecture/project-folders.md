# Project folders

Every project has exactly one folder, and everything for the project lives inside it, in a standard layout. A session
works in that folder. It may read and look around elsewhere where its rules allow, but it writes elsewhere only with a
permission and a stated reason, and every such write is shown and logged. Temporary files go to the session's own
scratch folder, which is removed when the session ends. Any file a session leaves outside every project folder is
listed on the project, with "move to project" and "delete". Ledger lines A1.21, A1.22 and A1.23 (W3;
2026-11-16).

## The folder and its layout

The folder is `<projects root>/<the project's name>`, made safe as one folder name on Windows and Linux, and a project
linked to AutoHUB (a Launch Site job) lives under `<projects root>/AutoHUB/<its name>` (L.14,
`server/features/project-folders/names.ts`). The name is chosen once, when the project is made, and stored
(`project_folder_settings.folder`, a path relative to the projects root): renaming a project keeps its folder.

- Only letters, digits, spaces and `._-()&+,@#!'` are kept, with no leading dot and no trailing dot or space, at most
  80 characters; a Windows device name (`CON`, `NUL`, `COM1`…) gets a trailing `_`; nothing left is `Project`.
- A second project with the same name (compared without case) is `<name> (2)`, and so on; the database refuses two
  projects naming one folder (`0003_readable_folders.sql`).
- The root keeps its own areas, which are never a project's folder at the root: `AutoHUB`, `scratch` (Scratch
  projects, `scratch/<project id>` until promoted), `backups`, and `org`, `person` and `server` (the layout before
  L.14; runs, evaluations and borrowed sandboxes still work under `server/` and `person/`). Dot-folders at the root are
  the app's: `.cc-builds` (the previews' builds), `.imports`, `.folder-moves` (the move's journals).
- Linking a project to AutoHUB (`projects.linkJob`) moves its folder under `AutoHUB/` at once when no session of it is
  answering; otherwise the next start's move does.

Every project has ONE folder of the app's inside it, named after the product (`.cuckcode` for the default brand, the
brand's `app.cli.projectFolder`, which equals its app folder): the agent's rules and written tools, and the plans,
knowledge, lane trees, sync bundles and scratch. That settles A1.14's `.cuck` vs `.cuckcode` question for one folder,
not two. The engine reads it from the brand (`withBrandFolders` in `server/core/app-folder/boot.ts`) unless the
environment names APP_FOLDER or PROJECT_FOLDER; before L.14 the engine had no brand and used `.app`. Two on-disk words
keep their spelling, because they are keys rather than folders: the lane clones' git config `cuck.lane` /
`cuck.laneBranch`, and the plan files' `<!-- cuck-plan` marker.

Inside it (`projectLayout` in `packages/agent-runtime/src/tools/project-layout/layout.ts`; the data folder is the
brand's, `PROJECT_FOLDER` on the reference server, never spelled in code):

| Kind       | Folder                             | What goes there                                        |
| ---------- | ---------------------------------- | ------------------------------------------------------ |
| repository | `repos/<name>/`                    | further repositories (the project's own is the folder) |
| plan       | `<data folder>/plans/`             | plans (where the harness's plan store keeps them)      |
| note       | `notes/`                           | notes, write-ups, research                             |
| artifact   | `artifacts/`                       | screenshots, diagrams, built pages                     |
| output     | `outputs/`                         | exports and results: reports, data files, archives     |
| scratch    | `<data folder>/scratch/<session>/` | temporary files of one session                         |

Every agent is told the layout twice: in its instructions (`withLayoutInstructions` adds it to the user-level
instruction file, so the project's own files still win) and through the read tool `get_project_layout`, which answers
the folder, each kind's subfolder and the session's scratch. Both come from one function, `layoutText`.

## The one-time move (L.14)

Projects made before L.14 still answer their old folder (`org/<organization>/<project>` or `person/<person>/<project>`,
by id) until the move gives them a readable one. The engine runs the move at every start, after the migrations and
before it listens, so no session is answering (`server/features/project-folders/move.ts`, the module's
`afterMigrate`). Once everything is moved it finds nothing and writes nothing. `PROJECT_FOLDER_MOVE` chooses what it
does:

| Value             | What happens                                                                                    |
| ----------------- | ----------------------------------------------------------------------------------------------- |
| `apply` (default) | move what is still in the old layout, writing a journal first                                   |
| `dry-run`         | write the plan to `<projects root>/.folder-moves/<time>-plan.json` and a log line; move nothing |
| `rollback`        | undo the newest applied move from its journal; while it stays set, nothing is moved again       |
| `off`             | do nothing                                                                                      |

What it moves:

- each project into its readable folder (a linked one under `AutoHUB/`);
- each project's old data folder (`.app`, or the older brand spellings) into the one app folder. The old folder is
  renamed whole, or merged entry by entry when the new one already exists. A folder holding anything the app did not
  make, or a name both hold, stays where it is and is listed in the journal's `left`;
- the previews' builds from `org/<id>/.cc-builds` (and `person/<id>`, `server/<id>`) into `<projects root>/.cc-builds`.

Emptied `org/<id>` and `person/<id>` folders are removed. Nothing is ever deleted.

**Rollback.** The journal (`<projects root>/.folder-moves/<time>.json`, 0600) records every step BEFORE the next one
starts. To undo the move, quit the app, start it once with `PROJECT_FOLDER_MOVE=rollback` in its environment, and keep
that value (or `off`) for later starts; with `apply` the next start moves the projects again. The rollback renames every
folder back and sets each project's folder setting back to what it was. To try the move first, start once with
`PROJECT_FOLDER_MOVE=dry-run` and read the plan. On a copy of a real app folder:
`node server/features/project-folders/testing/boot-move.ts <copy> dry-run|apply|rollback` (through `heavy`).

## Writes outside the folder (the gate)

`projectFolderGate` wraps a session's tool-host port, like the secrets' redacting decorator. It changes nothing in the
tool-host protocol, so it works the same over a local host, a worker and a sandbox.

- A write (`fs.write`, `fs.edit`, `fs.delete`, and both ends of `fs.move`) outside the project folder goes through
  only when the person holds the permission to write outside for this project AND the session declared a reason that
  covers the path (`declare_outside_write`, the path itself or a folder above it). Otherwise it answers
  `permission_denied` with `details.reason` `outside_project` or `no_reason`.
- Every outside write, allowed or refused, is reported with its tool, path, reason and outcome
  (`project_folder_writes` on the server, a JSON line in the CLI's state folder in its local mode). The session sees the
  refusal or the result in its tool call as it happens, and the project's Folder panel lists the writes with their
  reasons (read every few seconds).
- Inside or outside is decided by real path where the host's disk is this machine's (`realPath`): a symlink in the
  project that points out is outside. On a host elsewhere, every existing part of the path under the project is
  `fs.stat`-ed and a link anywhere on the way counts as outside.
- Commands (`cmd.run`, `pty.open`, `proc.spawn`) get `TMPDIR`, `TMP` and `TEMP` set to the session's scratch folder
  and run in the project folder unless they name another `cwd`.

Who may write outside: `project_folder_outside_writers`, one row per person and project, nobody by default. A
project's managers grant it (`setProjectOutsideWriter`; for a personal project, its owner). Reads are never gated
here: what a session may read is its host's root and rules.

A Docker sandbox mounts only its project folder, so the host cannot even name another project: the gate matters
where the host's root is wider (the bubblewrap sandbox or direct on the person's own machine, a worker).

## Stray files

While one of a session's commands runs, the folders it should never leave files in (its home folder, dot-entries
skipped, and the temp folder) are listed before and after the call; what appeared outside every project folder in
between is recorded once as that session's (`project_folder_strays`, with who and when). A new file written outside
with a declared reason is recorded too. Only what appears during the session's own call counts, so another process's
file in `/tmp` is not blamed on it; a background process writing later is not seen.

The Folder panel lists the strays still where they were left. "Move to …" files one under the project's subfolder for
its kind (by extension: a `.md` is a note, a `*-plan.md` a plan, an image an artifact, anything else an output), or into
another project the person can change. "Delete" removes only that file. Both refuse anything but a regular file
(never a symlink or a folder), anything inside the projects root and a file on another machine (listed, not touched).
A stray that is gone is marked so at the next read.

## Scratch: cleaned at the end, swept after

When a session ends, `endSessionFolders` removes exactly its own scratch folder (never another session's, never
through a symlink). Every hour the sweep removes scratch folders older than the project's retention
(`project_folder_settings.scratch_retention_days`, default 7) whose session is not live, which catches what a crash
left.

## Modes

|         | The engine (desktop app, `cuck`, `cuck serve`)                       | The CLI's old runtime (`legacyLocal`)                                                                      |
| ------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Records | the four tables                                                      | `<state>/project-folders.jsonl` (0600)                                                                     |
| Gate    | `sessionFolders` (`server/features/project-folders/wiring.ts`)       | `routedFolderGate` (`packages/cli/src/local/project-folder.ts`): one gate per session over the shared port |
| Strays  | watch on this machine's disk; a worker's are listed with its machine | watch on this machine                                                                                      |

## Where it is wired

- **Sessions** (`server/features/sessions/hosting.ts`): every turn's port goes through the session's gate
  (`turnHost` › `folders`), the `project-layout` tools are in every session's tool sets, the layout is added to its
  instructions, and closing a session (`PATCH /v1/code/sessions/:id` with `status: closed`) removes its scratch
  (`endSessionFolders`); a closed session takes no more replies. A session's folder state (its declared reasons) lasts
  the whole session (`foldersOfSession`).
- **Local mode**: the grant to write outside is a PROJECT SETTING (`project_folder_settings.outside_writes`, the same
  `setProjectOutsideWriter` endpoint naming the one person); the reason and the log stay. A session's file tools reach
  outside the project folder only through the gate: an absolute path outside goes to a host rooted at `/`
  (`outside-host.ts`), commands stay on the project host (sandboxed by default, or direct where the person turned the
  sandbox off). The gate's own scratch folder is made on disk, never asked for.
- **A worker lease**: the gate decides in the worker's own paths (the lease's root and platform) and its strays are
  recorded with the machine's id.
- **The CLI's `LocalBackend`**: `folders` routes each call through the running session's gate (`routedFolderGate`)
  and adds the layout tools (`LocalTransportOptions.project`, with `allowOutsideWrites`).
- **A project's own folder**: `project_folder_settings.folder` (relative to the projects root, `folder.ts`) is the
  folder `openForCode` answers; a project folder that is not a repository gets `repos/` for its repositories.
- **Scratch projects** (P.20, `scratch.ts`): `POST /v1/code/scratch/sessions` starts a session with no project in a
  new personal Scratch project under `<projects root>/scratch/`; `GET /v1/code/scratch/projects` lists them;
  `POST /v1/code/projects/:id/promote` renames one and moves its folder to a project's place, its files, git history
  and sessions kept. A chat that needs no folder at all is a projectless chat instead (no Scratch project, no folder:
  [agent sessions](agent-sessions.md#chats-with-no-project-2026-11-24)).

Not yet: the server's own sandbox host (its project is all it mounts) is not gated; backups, previews, imports and
safety scans still read the default folder, not a project's own setting; the CLI passes no `project` yet (the flag
is L.14's, with the readable layout).

Proof (local mode, the real app): `server/features/project-folders/verify-local-project-folders.test.ts`, with its
negative control and three mutants.

Proof: `scripts/verify/project-folders.ts` (verify-project-folders, with nine mutants).
