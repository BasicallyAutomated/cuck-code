# Use and package the CLI

The template ships a command-line app (`packages/cli`): users type the app's name in a terminal, in a project
folder, and get a coding agent there — an interactive terminal UI, or a headless `-p` mode for scripts and CI. A
plain run boots the app folder's engine on this machine, or attaches to the one the desktop app or `serve` already
runs ([the app](../architecture/local-mode.md)); the tools (files, commands, git, tests, checkpoints) run on this
folder with the protocol's security model ([coding architecture](../coding-architecture.md)). There is no sign-in.

The command's name is the brand's slug, by the same rules as the desktop package names (`slugOf` in
`brand/derive.ts`): a brand named "Acme" types `acme`, and so do the examples below (its variables are
`ACME_SERVER`, `ACME_CONFIG_DIR`). After a rebrand, use yours.

## Build, install, link

1. `pnpm cli:build` bundles everything into one Node 24 ES module, `packages/cli/dist/cli.js` (esbuild: Ink, React,
   the SDK, the tool host, the brand and the copy baked in), plus `dist/package.json` (publishable: the slug as
   `name` and `bin`, no dependencies), `dist/THIRD_PARTY_NOTICES.md` (every bundled package with its licence text)
   and `dist/README.md`. The build **fails** if a bundled package is not under a permissive licence (MIT, ISC, BSD,
   Apache-2.0, …: `PERMISSIVE` in `packages/cli/build.ts`).
2. `pnpm cli:link` puts the command on your PATH for development: a small launcher in `~/.local/bin` (Windows:
   `%LOCALAPPDATA%\Microsoft\WindowsApps`) that runs the build; `--bin-dir <dir>` picks another folder, `--remove`
   takes it away. Rebuilds need no re-link.
3. Install it like a user would: `npm install -g packages/cli/dist`. To publish, set the `version`, then
   `npm publish packages/cli/dist` (the workspace `packages/cli/package.json` stays `private`, so the sources are
   never published by accident).

After a rebrand: `pnpm brand:sync` (it owns `name` and `bin` in `packages/cli/package.json`, see
[rebranding](../rebranding.md)), then `pnpm cli:build`.

## Try it without an engine

```sh
acme --mock                       # interactive, on a temporary copy of the sample project
acme --mock -p "fix the failing test" --permission-mode acceptEdits --allowedTools test.run
```

`--mock` runs the app's whole mock backend in process and the shared mock coding agent's scenarios ("fix the
failing test", "add a multiply function", "explain src/format.ts", "install the dependencies", "support hours in
formatDuration"). Where its tools run (`--mock-workspace`):

- `sample` (default): a new temporary folder with the sample project "tiny-math" (one failing test; its tests run
  offline on Node's built-in runner: `packages/cli/src/sample.ts`);
- `copy`: a temporary copy of the current folder (without `node_modules`; refused above 5,000 files);
- `in-place`: the current folder itself, after a confirmation (`--yes` when headless).

Temporary folders are kept after exit, their path printed, so the result can be inspected.

## The engine on this machine

```sh
export ANTHROPIC_API_KEY=…        # read once, kept in memory, never written anywhere
acme                              # an interactive session in this folder
acme -p "fix the failing test" --permission-mode acceptEdits
```

A plain `acme` (or `--server local`, the default since L.15) boots the app folder's engine or attaches to the one
already running: the desktop app, `acme serve` or another terminal share it (the lock and the 0600 attach file,
[one engine per app folder](../architecture/local-mode.md#one-engine-per-app-folder-l10)). Its records (projects,
sessions, turns, the turn journal, the ledger) are in the engine's SQLite file in the app folder; the CLI's old
`<state>/local.db` is moved into it once and never written again. The model keys come from the environment, any one
vendor's enough (`ANTHROPIC_API_KEY` or the brand's prefixed variable, `FIREWORKS_API_KEY`, `OPENAI_API_KEY`; each
`*_BASE_URL` for a compatible gateway), or from an AI account saved in the app's vault. A key added to the environment
later joins an app default pool that holds only environment keys; a pool with a saved account of yours is left alone. `--continue` and `--resume` pick a session up; `acme doctor` checks the
environment.

Also: `acme serve` (the engine with no window, the web page on your network if you choose:
[Install › Serve](../install.md#serve-the-engine-with-no-window)), `acme mcp` (an MCP server on stdio for Claude Code
and editors, through the engine) and `acme claude` (Claude Code as this project's assigned Claude account).

## Interactive

`acme` in a project folder (or `acme "first prompt"`). A header names the version, the project (its git remote's
`owner/name`, else the folder), the server and the model; the window title names the folder (and the host over SSH).
The reply streams as markdown (code highlighted in the brand's syntax colours); each step is one row
(`▸ Read <file>`, `▸ Ran pnpm test ✓ 4 passed`, `▸ Ran … ✗ 1 failed · the first failure`), thinking collapses
to `◇ Thought for N s`, and each file edit is a filled panel with a numbered diff. A turn's finished steps go to the
scrollback as they finish; only the step in progress redraws. When the agent needs permission (`ask` mode), a panel
under the step asks, with the exact command or file: **[y]** once (or Enter), **[a]** for this session (every edit, a
command prefix such as "pnpm test:*", or a git tool), **[n]** no (or Esc); the digits 1–3 answer too.

| Key                         | Does                                                               |
| --------------------------- | ------------------------------------------------------------------ |
| Enter                       | sends                                                              |
| Shift+Enter, Alt+Enter, `\` | a new line (Shift+Enter where the terminal reports it)             |
| ↑ / ↓                       | history (on the first / last line)                                 |
| Tab                         | completes a slash command                                          |
| Ctrl+C                      | stops the turn; clears the prompt; at an empty prompt, twice: exit |
| Ctrl+D                      | exits at an empty prompt                                           |

Slash commands: `/help`, `/clear` (a new session), `/model [id]`, `/mode [ask|acceptEdits|plan|bypass]`,
`/resume [id]`, `/config [key value]`, `/checkpoint` (list; `save [label]`; `restore <id>` puts the files
back), `/exit`. The status bar shows the model, the permission mode, the project, and tokens and cost when the
engine reports them (`MessageUsage`), with the keys on the right.

Colours: 24-bit where the terminal has it, else the nearest of 256, else of 16 (filled panels and bars need 256 or
more; with fewer, a panel is a left bar); the dark brand values on a dark
terminal, the light ones on a light terminal (the COLORFGBG variable many terminals set, or `acme config set theme light`). `NO_COLOR` turns
colour off; `FORCE_COLOR=0|1|2|3` overrides the detection. Output that is not a terminal gets no escape codes.

## Headless (scripts and CI)

```sh
acme -p "explain src/format.ts"                                   # the reply's text on stdout
echo "fix the failing test" | acme -p - --output-format json       # the prompt from stdin
acme -p "…" --output-format stream-json                            # one JSON event per line
acme -p "…" --continue                                             # the folder's last session
acme -p "…" --resume <session-id>
```

- `--output-format text` (default) streams the reply's text; `json` prints one result object at the end
  (`HeadlessResult` in `packages/cli/src/headless.ts`: `subtype`, `exitCode`, `sessionId`, `result`, `parts`,
  `steps`, `durationMs`, `usage`, `permission`, `error`, `root`); `stream-json` prints one event per line
  (`init`, `text`, `part`, `tool_use`, `tool_output`, `tool_result`, then the `result`).
- `--permission-mode plan|ask|acceptEdits|bypass` (default `ask`, or the `permissionMode` setting). `bypass` needs
  `--allow-bypass` as well and prints a warning; the folder boundary, the protected paths and the deny list still
  hold.
- `--allowedTools` runs tools without asking: a tool (`fs.edit`, `test.run`, `git.commit`), a group (`files`,
  `commands`, `git`, `tests`, `checkpoints`), a family (`git.*`) or a command pattern (`cmd.run(pnpm test:*)`).
  `--disallowedTools` refuses them outright (a whole group is also left out of the session, so the agent knows).
- `--max-turns <n>` stops after n agent steps (tool calls). `--model <id>` picks the model.
- Headless never asks. In `ask` mode an action that needs permission **stops the turn before it runs** and exits 3;
  the message names the `--allowedTools` entry that would allow it.

### Exit codes

| Code | Meaning                                                                   |
| ---- | ------------------------------------------------------------------------- |
| 0    | done                                                                      |
| 1    | failed: the engine, the network or a tool host failed                     |
| 2    | bad usage: a flag, a value, a missing prompt, a setting; nothing ran      |
| 3    | permission needed (headless `ask` mode); nothing was done for that action |
| 4    | the engine refused this terminal (a wrong or stale launch token)          |
| 5    | `--max-turns` reached                                                     |
| 130  | interrupted (Ctrl+C; a second one exits at once)                          |

### CI example

```yaml
- run: npm install -g ./packages/cli/dist # or the published package
- run: >
    acme -p "fix the failing test" --output-format json
    --permission-mode acceptEdits --allowedTools "test.run" --max-turns 30 > agent.json
  env:
    ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
    ACME_CONFIG_DIR: ${{ runner.temp }}/agent-config
```

CI needs no sign-in: the job boots its own engine in a fresh app folder, with the key from the environment.

## Settings

`acme config list | get <key> | set <key> <value> | unset <key>`, with `--global`, `--project` or `--local`:

| Key                                 | Default where    | What                                                               |
| ----------------------------------- | ---------------- | ------------------------------------------------------------------ |
| `server`, `model`, `permissionMode` | global           | the engine (`local`), the model, the default mode (never `bypass`) |
| `theme`, `auditLog`                 | global           | `auto`/`dark`/`light`; one audit line per agent action             |
| `testCommand`, `junitPath`          | project          | what "run the tests" runs, and its JUnit report                    |
| `denyCommands`, `protectedPaths`    | global / project | more deny patterns, more protected globs (`.env*`)                 |
| `allowCommands`, `envPassthrough`   | local            | commands that skip the prompt, variables commands may see          |
| `runGitHooks`                       | local            | run the repository's hooks when the agent commits (false)          |

- **global**: the user's settings file (`$XDG_CONFIG_HOME/acme/config.json`, `%APPDATA%\acme` on Windows).
- **project**: `.acme/config.json` in the project, shared with the team — only keys that cannot widen what the
  agent may do.
- **local**: this project, but in the user's own file. A cloned repository can never allow commands, pass
  secrets through or turn git hooks on for itself: those keys are refused in the project file.

Flags and `ACME_SERVER` / `ACME_MODEL` beat the files; lists add up across places. State (the sessions list
for `--continue`, prompt history, the audit log) lives in `$XDG_STATE_HOME/acme` (`%LOCALAPPDATA%` on
Windows); `ACME_CONFIG_DIR` and `ACME_STATE_DIR` move both.

**Git hooks:** commits the agent makes skip the repository's hooks by default (`git commit --no-verify`), because a
hook runs arbitrary code. `acme config set runGitHooks true` turns them on for the current project only.

## Security

What holds in every mode, enforced by the local tool host and tested by its conformance suite: the folder boundary
(no path, symlink or `..` outside the root), `.git/` and the protected globs untouchable by the file tools, the
command deny list (`DEFAULT_DENY_PATTERNS` plus `denyCommands`), a scrubbed environment for commands (no tokens,
keys or cloud credentials unless passed through by name), output caps and timeouts, and an audit line per action
(tool, target, decision — never contents). By default the agent's commands also run in the engine's sandbox
(bubblewrap on Linux; `LOCAL_SANDBOX=off` runs them directly).

## Single-file binaries (optional)

`dist/cli.js` is already one file; it needs Node 24 on the machine. A binary with Node inside is possible with
Node's single executable applications (SEA), but not yet with Node 24: its SEA runs a CommonJS entry only, and the
bundle is an ES module with top-level await (the terminal UI's layout engine loads its WebAssembly that way). Once
the project moves to a Node release whose SEA accepts an ES module entry (`"mainFormat": "module"` in the SEA
config; check the release's SEA documentation):

1. `pnpm cli:build`.
2. A SEA config: `{ "main": "packages/cli/dist/cli.js", "mainFormat": "module", "output": "sea.blob",
"disableExperimentalSEAWarning": true }`, then `node --experimental-sea-config sea.json`.
3. Copy the `node` binary, remove its signature on macOS/Windows, inject the blob with `postject` (MIT; sentinel
   `NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2`), and sign it again. Build per OS and architecture.

## Tests to add

- A new flag or setting: `packages/cli/test/args.test.ts` or `packages/cli/test/commands.test.ts`.
- New output: `packages/cli/test/headless.test.ts` (the json and stream-json snapshots; `pnpm exec vitest run
packages/cli -u` updates them after a deliberate change).
- A new widget or key: `packages/cli/test/terminal.test.ts`, `packages/cli/test/tui.test.tsx` (ink-testing-library).
- The engine from the CLI: `packages/cli/test/one-engine.test.ts` (attach, `mcp`, a turn with no `local.db`) and
  `packages/cli/test/local-db-migration.test.ts`; the old in-process runtime: `packages/cli/test/local.test.ts`.
- Anything that touches permissions: `packages/cli/test/permissions.test.ts`; the built bundle end to end:
  `packages/cli/test/e2e.test.ts`.

**Done when:** `pnpm verify` is green.
