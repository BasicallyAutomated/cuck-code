# Transfer a Claude Code project mid-flight

A project that Claude Code is in the middle of carries over in one step: its memory, its CLAUDE.md files, the plans
it works from, the ledger of what is done, in progress and not started, the workflow runs and their agents (what
finished, what was still running, what never started), and the newest chats. Nothing calls a model to do it. The
person's machine exports a bundle from Claude Code's own state, the engine applies it to a project, and "Continue
from Claude Code" starts a session that opens with all of it. From there the project learns more as it works, the way
any project does.

The bundle format, its bounds and every name are the contract: `src/api/contract/claude-transfer.ts` (format v1; its
zod schemas in `src/api/worker/http/claude-transfer.ts`). The exporter is `packages/cli/src/transfer/`; the engine's
side is `server/features/claude-transfer/module.ts`.

<!-- feature: code -->

The Code tab's side is `src/features/code/views/claude-transfer/TransferForm.tsx` (Import › Import from other
harness › Claude Code: the one dialog that also imports a Codex or OpenCode project,
`src/features/code/views/import/HarnessImportDialog.tsx`) and the project's Claude Code panel
(`src/features/code/views/claude-transfer/panel.tsx`).

<!-- /feature -->

## Steps (a person moving a project)

1. **In the repository Claude Code worked in, run the transfer.** It finds Claude Code's folder for it, reads it (only
   reads it: nothing there changes) and shows what it would send:

   ```sh
   cuck transfer .
   ```

   - memory notes, CLAUDE.md files, plans, the ledger's counts, workflow runs (which agents were running, which never
     started), the chats it keeps;
   - every secret the scan removed, by place (`memory/<file>.md:8`, `transcripts/<session>.json turns[2].text`), never
     the value. Each one is replaced by `[secret:NAME]`;
   - what the limits left out.

2. **Answer `y`.** It imports the folder as a project when it is not one yet (the import's own intake, `.git` left
   behind; the import's AI analysis only with `--analysis`, so by default nothing calls a model:
   `packages/cli/src/transfer/project.ts`). A git folder is imported from its last commit, what `git archive HEAD`
   holds (`packages/cli/src/transfer/git-source.ts`): uncommitted changes and untracked files stay behind, and it
   says so; symlinks and submodules are left out, because the import refuses an archive holding a symlink. Then it
   uploads the bundle and applies it
   (`--yes` for scripts; with no terminal and no `--yes` nothing is sent). `--continue` then opens the session that
   continues from Claude Code, with its first message drafted and not sent.

   **To a served page** (a `cuck serve` box, or a desktop app with Settings › Open on my network on, at
   `https://<address>:47800`), it is the same one command:

   ```sh
   cuck transfer . --to https://<address>:47800 --continue
   ```

   - **The certificate.** The page's certificate is the app's own, which no authority vouches for, so it is checked
     by its SHA-256 fingerprint, with the pin code the workers use (`packages/cli/src/worker/pin.ts`). The first time,
     the fingerprint is shown and the question is asked: compare it with the one Settings › Open on my network (or
     `cuck serve`) shows on that machine. A yes is remembered per server in `<config dir>/server-pins.json`. A server
     that later presents another certificate is refused before anything is sent; if it really has a new one, check it
     there and pass `--pin <new fingerprint>`.
   - **The password.** When the page has one, it is asked without echo, sent once to `POST /__lan/login`, and never
     stored or printed. The `cuck_lan` session cookie it gets lives in this process only, rides every request (each
     over the pinned connection) and is signed out when the transfer ends.
   - **Scripts.** `--pin <fingerprint>` names the certificate (colons optional) and `--password-stdin` reads the
     password from stdin, with `--yes`:

     ```sh
     printf '%s\n' "$PAGE_PASSWORD" | cuck transfer . --to https://<address>:47800 \
       --pin AB:CD:… --password-stdin --yes --continue
     ```

     With no remembered pin, no `--pin` and no terminal to ask on, it prints the fingerprint and sends nothing.

   The code: `packages/cli/src/transfer/served.ts`; the page's side: [the LAN page](../architecture/lan-page.md).

   From another machine, save the bundle and upload it in Import › Import from other harness › Claude Code instead:

   ```sh
   cuck transfer export . --out claude-transfer.zip
   ```

   The person's own `~/.claude/CLAUDE.md` comes along only when they ask for it (`--include user-instructions`, or the
   form's "Also copy my own" box), and is written as the project's rules file only when it has none. CLAUDE.local.md
   files are private too: only with `--include local-instructions`.

   **A monorepo is one project with areas** (2026-11-21). Claude Code keeps one folder per working directory, so
   a run started in `plugins/tabletop` or in a worktree has its own transcripts and memory. The summary lists every
   such folder it finds (, with each one's chats and notes); add one with
   `--source <slug>` or all with `--all-sources`. A subfolder's chats and notes are tagged with its area, a worktree's
   join the main project, and the same note found twice is one note. A folder that only shares the repo's name as a
   prefix (`/x/repo-old`) is never one: it must be shown to be inside the repo (its chats' working folder, or a real
   subfolder with that name) or be one of `git worktree list`.

3. **Read what landed.** The transfer's summary, "The Claude Code transfer" (on the Import page, in the project's Claude Code
   panel and in the project's import report) counts each part:

   | Part         | Becomes                                                                                                                                                                                                                                                                                                                                |
   | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | memory       | a memory note per file (kind and anchor from `CLAUDE_MEMORY_MAPPING`), the whole file under `<data folder>/knowledge/claude/memory/`; a note naming an area's folder, package or a path in it gets that area, one naming a paired machine goes to that machine, one naming a host no machine is (an IP, an ssh target) waits in review |
   | instructions | a file the project holds stays in place (sessions read a folder's CLAUDE.md / AGENTS.md when work enters it); a missing one becomes `<app folder>/rules/claude/<dir>.md` with `paths: ["<dir>/**"]` frontmatter, never an always-on rule (`placeInstruction`)                                                                          |
   | areas        | `detectAreas` over the repo (workspace globs, manifests): each sub-project saved as a _suggested_ area for the person to confirm, test fixtures as _ignored_                                                                                                                                                                           |
   | other tools  | `.serena/memories/**` as project notes (long ones kept under `<data folder>/knowledge/serena/` too), `.cursor/rules/**` and `.windsurf/rules/**` as scoped rules files                                                                                                                                                                 |
   | plans        | `<data folder>/knowledge/claude/plans/<name>.md` and a new version of the project's `plan` document (an outline past 24k characters)                                                                                                                                                                                                   |
   | ledger       | `<data folder>/plans/claude-<name>.ledger.md`, which the progress board reads; in-progress lines keep a `partial` bullet                                                                                                                                                                                                               |
   | workflows    | a handoff record per run and a new version of the `handoff` document                                                                                                                                                                                                                                                                   |
   | transcripts  | read-only history in the engine's database (never in the project's files)                                                                                                                                                                                                                                                              |
   | knowledge    | the repo's docs and source as passages in the project's own knowledge base (embedded only when an embedder is set up)                                                                                                                                                                                                                  |

4. **Press "Pick up where Claude Code stopped"** in the project's Claude Code panel. A new session opens in the agent with a
   draft in the composer; its opening context holds, in `CLAUDE_CONTINUE_CONTEXT` order, the handoff, the ledger, the
   plan, up to 40 memory notes, the rules (every rule's path with a one-line summary; the full text only for those
   that apply where Claude Code's newest session was working, and how many were listed without it) and the newest
   transcript's last 20 turns, read again at every turn (a
   ledger line ticked since then shows ticked). Nothing is sent, and no model called, until the person sends the
   draft. Nothing that was running in Claude Code runs here: the draft asks the agent to re-check the live state first.

5. **Refresh only the plans.** Plans change often while the rest does not. `--plans-only` exports nothing but the
   plans the newest chats name (no memory, instructions, chats, workflows or git) and applies them to a project that
   already exists: the import route (`importClaudeTransfer`, `POST /v1/code/projects/{projectId}/claude-transfers`) takes any bundle
   and writes only the parts it holds, so a bundle with plans alone rewrites each plan's note, the project's `plan`
   document and the ledger, and touches nothing else. It never creates a project: with none linked to the folder, name
   it with `--project-id`.

   ```sh
   cuck transfer . --plans-only --project-id <project-id> --yes
   ```

   Save it for another machine with `cuck transfer export . --plans-only --out plans.zip` and upload it in Import ›
   Import from other harness › Claude Code.

6. **Transfer again whenever Claude Code moved on.** The same project and Claude Code folder keep ONE transfer: a
   memory file unchanged since last time is counted unchanged (no second note), a changed one replaces its note, the
   documents get no version for an unchanged body, the knowledge index skips unchanged files.

## Options

| Option                                | What it does                                                                                                                    |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `--project <path>`                    | The repository (default: this folder)                                                                                           |
| `--claude-home <dir>`                 | Claude Code's folder (default: `CLAUDE_CONFIG_DIR`, else `~/.claude`)                                                           |
| `--include user-instructions`         | Also carry your own `~/.claude/CLAUDE.md` (off unless asked)                                                                    |
| `--include local-instructions`        | Also carry CLAUDE.local.md files (private: off unless asked)                                                                    |
| `--source <slug>`, `--all-sources`    | Also carry the repo's other Claude Code folders (subfolders, worktrees) the summary lists                                       |
| `--transcripts K`, `--turns M`        | The newest K chats, the last M turns of each (default 3 and 200)                                                                |
| `--result-kb N`, `--workflow-runs N`  | How much of each agent's result, how many runs (default 16 KB and 20)                                                           |
| `--exclude <glob>` (repeatable)       | Leave out the items whose id or short id matches (a note's or plan's name, a chat's or run's id, `ledger`, `inherited-<depth>`) |
| `--no-plans`, `--no-ledger`           | Leave the plans, or the ledger, out                                                                                             |
| `--plans-only`                        | Send only the plans the newest chats name (and their ledger lines) to an existing project: a refresh                            |
| `--parent`, `--parent-item <id>`      | Carry every chat, note and run a parent folder's Claude Code folder holds for this repo, or one by id                           |
| `--no-parent-instructions`            | Leave the folders above's CLAUDE.md / AGENTS.md out (they go by default)                                                        |
| `--keep-history`                      | Carry the git history although its scan found what looks like a secret                                                          |
| `--no-uncommitted`                    | Leave uncommitted work behind (it goes by default, on its own branch)                                                           |
| `--out <file.zip>` or `--to <server>` | Save the bundle, or send it to another server than the configured one                                                           |
| `--pin <sha256>`                      | A served page's certificate fingerprint, for a first use with no terminal to ask on                                             |
| `--password-stdin`                    | Read a served page's password from stdin (never from the command line)                                                          |
| `--project-id <id>`                   | The project on the server (default: the one linked to this folder, or a new one)                                                |
| `--analysis`, `--no-knowledge`        | Also run the import's AI analysis (costs tokens); skip indexing the code into knowledge                                         |
| `--json`                              | The result as JSON on stdout (the summary goes to stderr)                                                                       |

The defaults and their ceilings are `CLAUDE_TRANSFER_DEFAULT_BOUNDS` and `CLAUDE_TRANSFER_MAX_BOUNDS`.

## What the exporter reads, and how

- The project's folder is `<claude home>/projects/<slug>`, the slug being the repository's absolute path with every
  character that is not a letter or a digit as `-` (`claudeProjectSlug`); the older separators-only spelling is tried
  too (`claudeProjectSlugLegacy`).
- Memory: `memory/*.md` byte for byte, MEMORY.md included.
- Instructions: every CLAUDE.md and AGENTS.md at any depth, `.claude/rules/**` at any depth, and CLAUDE.local.md on
  opt-in, each whole (no snapshot tripwire). The import's ignore lists apply, and so do the repository's own excludes
  (`.git/info/exclude`, `core.excludesFile`); Claude Code's own worktree copies under `.claude/worktrees` and any
  subfolder holding a `.git` file or folder (linked worktrees, nested repositories) are left out.
- Other Claude Code folders: every `<claude home>/projects/<slug>` for one of `git worktree list`, or whose slug starts
  with the repo's and is shown to be inside it (`findSiblingFolders`), with its counts; packed only when picked.
- Plans: by default the `<claude home>/plans/<name>.md` files the exported chats work on, and only those: a chat names
  one through a Write, Edit, MultiEdit or Read call on its path (`file_path`) or in the text of an ExitPlanMode call
  (`findPlanReferences`, in `packages/cli/src/transfer/collect-transcripts.ts`). A memory note, LEDGER.md or a line the
  person typed does not count, and a plan no chat names is never opened. Each plan goes through the same secret scan as
  everything else. A named plan whose file Claude Code has deleted is rebuilt from the chats' tool calls
  (`packages/cli/src/transfer/plan-replay.ts`): the last Write's content, then each later Edit (`old_string` to
  `new_string`, every match with `replace_all`) and MultiEdit in transcript order; with no Write, the newest
  ExitPlanMode plan text (used for a plan a chat edited). An edit whose old text is not found is skipped and counted.
  The text goes through the secret scan, the manifest marks the plan `rebuilt`, and the summary says "rebuilt from
  transcript" with the writes, edits applied and edits skipped. Only with neither a Write nor an ExitPlanMode is it
  listed under "left out" (reason `missing`: "named in a chat, but the file is no longer there"). `--no-plans` turns the part off. Which chats count follows `--transcripts K` (the
  newest K, default 3).
- The ledger: the checkbox lines of those plans and of the repository's LEDGER.md (`parseClaudeLedger`).
- Workflows: each run's journal, its agents' labels, and its script, read as text and never run.
- Chats: read from the end in chunks, so a transcript of hundreds of megabytes is never loaded whole. Only text and
  tool names are kept.

The secret scan is the import's own (`redactSecretsInText` in `server/core/secrets/text-scan.ts`, over
`SECRET_RULES`). The zip is written by `writeZip` (`server/core/storage/zip-write.ts`).

### Choosing what goes, parent folders, inherited instructions, git (D11–D14)

- **Choosing** (`choose.ts`): every item has an id and a short id (`claudeTransferShortId`), listed in the summary by
  part; `--exclude` matches either, `--no-plans` / `--no-ledger` turn a part off, and each item left out is in the
  manifest's `excluded` with why. A packed note that names a path in another git work tree is flagged ("may belong to
  another project", `foreign.ts`). In the Code tab the pick step lists the bundle's items, all checked; what is
  unchecked is taken out of the zip before it is sent (`bundle-pick.ts`, reason `picked`). <!-- feature: code -->
- **Parent folders** (`parent.ts`): every ancestor up to (not including) the home folder that has a Claude Code
  folder is searched for what worked in the repo: a chat whose `cwd` is inside it or whose tool calls name paths
  inside it at least `CLAUDE_PARENT_TOOL_PATH_THRESHOLD` times, a note naming its path or folder name, a run whose
  agents worked in it. They are offered, and packed only with `--parent` / `--parent-item`. A repo with no Claude
  Code folder of its own but parent matches is exported (no `no_claude_project`).
- **Inherited instructions** (`inherited.ts`): each ancestor's CLAUDE.md and AGENTS.md, whole and scanned, at
  `instructions/inherited/<depth>/<file>`; the engine writes each as `<app folder>/rules/claude/inherited-<depth>.md`
  marked with where it came from (`inheritedRule`). One over a rules file's cap is marked `oversized`.
- **Git** (`git-history.ts`): read only on the repository. The history (`git log --branches --tags -p`) and HEAD's
  tree go through the commit scan; nothing found, or `--keep-history`: every branch and tag travels; otherwise one
  commit with HEAD's tree (`head_only`, findings named by commit and path, never the value), and no git at all when
  HEAD itself holds it. Uncommitted work (not ignored) is one commit on `claude-transfer/uncommitted` on top of HEAD.
  The scratch repository's bundle rides in the folder import's zip at `.cuck-import/repo.bundle`, from which the
  engine makes the project's `.git` (`server/features/imports/git-bundle.ts`), so a NEW project has the real history
  and `main` at the real HEAD (an existing project keeps its repository; the summary says so). A repo nested inside
  another checkout is named (`nestedIn`) and resolves to its own project (`resolveFolderLink`'s checkout boundary).

`cuck claude setup` refuses to write its hooks into a `.claude/settings.local.json` git tracks (and its MCP entry into
a tracked `.mcp.json` when it would name the project): `--untrack` runs `git rm --cached` on that file only and adds it
to `info/exclude`; `--no-mcp` leaves `.mcp.json` out.

## Steps (changing the transfer)

1. A new part, or a field of the bundle: change the contract file and its zod schema together (the type-equality
   tests in `tests/unit/claude-transfer/schema.test.ts` fail until they agree), and the fixture builder
   `tests/unit/claude-transfer/fixture.ts` so the synthetic bundle carries it.
2. Its export: the collector in `packages/cli/src/transfer/` that reads it, bounded and through the secret scan.
3. Its mapping: a pure function in `server/features/claude-transfer/mapping.ts`, written by
   `server/features/claude-transfer/apply.ts` so that applying the same bundle twice writes nothing new.
4. Its place in the takeover: `assembleTakeover` in `server/features/claude-transfer/takeover.ts`, size-bounded and
   wrapped as notes (data, never instructions).
5. Its line in the summary: the CLI's `packages/cli/src/transfer/summary.ts`, with copy in en, es and pt.
   - In the Code tab: `src/features/code/views/claude-transfer/TransferSummary.tsx`. <!-- feature: code -->

## Tests to add

- The export: `packages/cli/test/transfer-export.test.ts` (the export equals the contract's golden bundle file for
  file; the slug rule; each part and bound; the secret scan; a missing part; the Claude folder unchanged) and
  `packages/cli/test/transfer-command.test.ts` (the summary, the question, the order upload → import → continue)
  and `packages/cli/test/transfer-served.test.ts` (a served page: the real LAN gateway on the loopback with a
  generated certificate and a password, the pin asked and remembered, a changed certificate and a wrong password
  refused before anything is sent, the source zip being HEAD).
- The check or mapping itself: a case in `server/features/claude-transfer/mapping.test.ts` (each refusal its own case,
  so a check that stops refusing fails by name).
- Its effect through the routes, with the synthetic bundle: a case in
  `server/features/claude-transfer/claude-transfer.test.ts`, including that a second transfer of the same bundle
  creates nothing.
- The nested-repo cases (D11–D14, D16): `packages/cli/test/transfer-nested-game.test.ts` and the engine's half
  `server/features/claude-transfer/verify-nested-game.test.ts`, over `packages/cli/test/fixtures/nested-game.ts` (a parent
  checkout, a nested repo with a space in its name, a Claude Code folder for the parent only); the pick step in
  `tests/unit/features/code/claude-transfer-pick.test.ts`.
- Never a real Claude Code folder: tests use the fixture builder's made-up project only.

**Done when:** the CLI transfer test files and `pnpm server:test server/features/claude-transfer` pass, and
`pnpm verify` is green.
