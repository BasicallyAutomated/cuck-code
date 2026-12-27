# Coding workspace architecture

The template supports coding-agent apps (in the manner of Claude Code, Cursor or Replit) with one architecture:
**remote model, local tools**. The agent loop runs on the backend, next to the model; it streams tool requests; a
**tool host** runs them where the code lives and sends the results back. Everything here is a contract the Code tab
(Wave 5C), the CLI (5D) and the desktop app's local mode (5E) build on.

```text
                     ┌──────────────────────────── backend ─────────────────────────────┐
  user ──message──▶  │  agent loop (LLM) ──tool calls──▶ session permission gate         │
                     │        ▲                                │                          │
                     │        └────────── tool results ◀───────┤                          │
                     │                                         ▼                          │
                     │                  server-hosted: the sandbox's tool host            │
                     └───────────────────────────│───────────────────────────────────────┘
                              SSE reply stream   │  tool.request events (client-hosted)
                              realtime frames    ▼  submitCodeToolResult
                     ┌──────────── where the code lives (client-hosted sessions) ─────────┐
                     │  CLI (Node tool host)  ·  desktop local mode (Rust tool host)       │
                     │  confinement · deny list · env scrubbing · audit · local prompts   │
                     └────────────────────────────────────────────────────────────────────┘
```

- **Server-hosted sessions** (`toolHost: 'server'`, the web app and the desktop app by default): the backend's
  sandbox runs the tools. The session's permission gate asks the user through `permission_request` parts; in `ask`
  mode edits arrive as pending `file_edit` parts the user accepts or rejects per hunk.
- **Client-hosted sessions** (`toolHost: 'client'`: the CLI, the desktop app's local mode): the reply stream
  carries `tool.request` events; the client runs each on its own tool host and posts the result with
  `submitCodeToolResult`. The local host enforces the security model and asks the local user; the server never
  touches the user's files.

## Where things live

| Piece                                    | Path                                                                                            |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Tool-host protocol v1                    | `packages/tool-host/src/protocol` (tools, messages, errors, permissions, limits)                |
| Security building blocks                 | `packages/tool-host/src/policy` (paths, commands, env, redaction, gate, audit)                  |
| Generic host (validation → gate → audit) | `packages/tool-host/src/host/dispatch.ts`                                                       |
| Node host and the `tool-host` CLI        | `packages/tool-host/src/node`                                                                   |
| In-memory host (mock sandbox)            | `packages/tool-host/src/memory`                                                                 |
| Rust host (desktop local mode)           | `src-tauri/tool-host` (crate `app-tool-host`), run by `src-tauri/src/local_mode.rs`             |
| Local mode in the app                    | `src/app/code/local`, `Platform.localTools` (`src/platform/tauri/local-tools.ts`)               |
| Wire (NDJSON / WebSocket frames)         | `packages/tool-host/src/wire`                                                                   |
| Conformance suite                        | `packages/tool-host/conformance` (`defineConformanceSuite`)                                     |
| Code API contract                        | `src/api/contract/code.ts`, agent parts in `src/api/contract/agent-parts.ts`                    |
| Schemas                                  | `src/api/worker/http/code.ts`, `src/api/worker/http/agent-parts.ts`                             |
| Mock workspace and agent                 | `src/api/worker/mock/code-workspace.ts`, `src/mocks/code/agent.ts`, `src/mocks/code/`           |
| Switches                                 | `CAPABILITIES.code` in `config/capabilities.ts`, read by `codeWorkspaceSwitches()`              |
| SDK                                      | `packages/sdk` ([README](../packages/sdk/README.md))                                            |
| CLI (terminal UI, headless, local tools) | `packages/cli` ([use-the-cli](recipes/use-the-cli.md))                                          |
| Workspace backend seam (server or local) | `packages/ui/src/adapters/transport.ts`; the local one: `src/app/code/local/local-workspace.ts` |
| The Code tab                             | `src/features/code` ([The Code tab](#the-code-tab)) <!-- feature: code -->                      |

## The server's code module (A1.13)

`server/features/code/module.ts` serves every non-agent endpoint of the Code API on the reference server. A
project's files live in its folder under the storage root (`PROJECTS_ROOT`) and are read and written on the hub
through a tool host (`createToolHost` over `NodeFs`: confinement, `.git/` and the protected globs). Nothing is RUN in
the engine's own process: git, test runs and terminals go to the project's sandbox (bubblewrap on this machine by
default, or a Docker sandbox through the runner: `runner/`, `server/features/sandboxes`), because a repository's own
config can name programs (`core.fsmonitor`, filters, hooks). Terminals are the runner's
`ptyOpen` TTY execs, streamed back with offsets as `code.terminal.output` over realtime (terminal resume, below). The app
(one person, their own machine) runs those commands on the machine itself when the project is set to direct. The sandbox image is `server/features/code/sandbox/Dockerfile`;
the proofs are `server/features/code/projects.test.ts` and `server/features/code/tools.test.ts`, and
`server/features/code/check-backend.ts` (the conformance kit over the real stack, `--area code --writes`; the
server-mode code.test is archived with server mode).
The browser walk is `tests/e2e/code-walk` (desktop and phone). <!-- feature: code -->

## Protocol reference (v1.0)

`TOOL_PROTOCOL_VERSION` is `major.minor`: majors must match (the `hello` exchange refuses a mismatch with
`protocol_error`); minors only add (new tools announced in `hello.tools`, new optional inputs and output fields).
Messages are JSON, one per NDJSON line on stdio or one per WebSocket text frame (`ClientMessage`, `HostMessage`):

- client → host: `hello`, `call` (`id`, `tool`, `input`, optional `timeoutMs`), `cancel`, `permission.reply`,
  `shutdown`;
- host → client: `hello` (protocol, host, tools, limits, mode), `event` (command output, test cases), `result`
  (exactly one per call: `ok: true` with `output`, or `ok: false` with `error`), `permission.request`,
  `pty.output`, `pty.exit`, `error` (a bad frame).

**Tools** (inputs and outputs: `ToolSignatures`; validation: `validateInput`):

| Group       | Tools                                                                                                                                                                                                                     |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| files       | `fs.read` (line ranges, base64 for binary), `fs.write`, `fs.edit` (text edits or a unified-diff patch, always against `baseEtag`), `fs.list`, `fs.glob`, `fs.grep` (ripgrep semantics), `fs.stat`, `fs.move`, `fs.delete` |
| commands    | `cmd.run` (streamed output, exit code, timeout, cancel, output cap), `pty.open`, `pty.input`, `pty.resize`, `pty.close`                                                                                                   |
| git         | `git.status`, `git.diff`, `git.commit`, `git.branch.list`, `git.branch.create`, `git.branch.switch`, `git.log`                                                                                                            |
| tests       | `test.run` (streamed; structured suites and cases from JUnit XML or TAP, or the host's own runner)                                                                                                                        |
| checkpoints | `checkpoint.create`, `checkpoint.restore`, `checkpoint.list`                                                                                                                                                              |
| machine     | `sys.stats` (protocol 1.1: cores, CPU busy share, load averages, memory, the project disk, uptime; a read, never asks)                                                                                                    |

Conventions: paths are root-relative with `/` (an absolute path inside the root is accepted and mapped); text is
UTF-8 (BOM kept) or BOM-marked UTF-16, returned with `\n` and written back with the file's own line ending; a file
with a NUL in its first 8 KiB, or that does not decode, is binary (`binary_file` for text tools); etags are
`sha256:<hex>` of the raw bytes and a stale one is `conflict`. Limits (`DEFAULT_LIMITS`, announced in `hello`):
frame size, read and write sizes, output cap, grep and glob result counts, timeouts per kind. A command stopped by a
cancel, its timeout or the output cap still answers `ok` with `termination` set; any other cancelled call answers
`cancelled`, a timed-out one `timeout`; a permission wait does not count against the timeout.

**Errors** are the closed set `TOOL_ERROR_CODES` (`invalid_input`, `unknown_tool`, `unsupported`, `not_found`,
`already_exists`, `not_a_directory`, `is_a_directory`, `outside_root`, `protected_path`, `permission_denied`,
`command_denied`, `conflict`, `edit_no_match`, `edit_ambiguous`, `patch_failed`, `binary_file`, `too_large`,
`timeout`, `cancelled`, `git_error`, `not_a_repository`, `io_error`, `protocol_error`, `internal`).

**Terminal resume (A1.12).** `pty.output` events carry no position, so a client that drops and returns has lost what
the shell printed meanwhile. `TerminalLogs` (`packages/tool-host/src/wire/terminal.ts`) keeps a log per terminal
that outlives connections: every chunk is numbered by the UTF-16 code units before it, the last 1,000,000 are kept,
and a client attaches with `term.attach { ptyId, fromOffset }`. The server replays the chunks after `fromOffset`,
then streams live output, in one turn of the event loop (nothing lost or repeated between the two); an offset the
log no longer holds (or one past its end) answers `term.reset` and the client clears its screen and continues from
there. `ResumableTerminal` is the client half: it reconnects with backoff, resumes from the offset it last
applied and trims any overlap, so the consumer sees every character once. The frames are plain JSON text, so the
same log serves a WebSocket (`webSocketChannel`) or the app's realtime transport (`RealtimeTransport.subscribe(channel,
fromOffset)`).

On the server, each terminal of the code module has such a log (`server/features/code/terminal-logs.ts`, the last
256,000 characters). Its live output goes to the terminal's owner as `code.terminal.output { terminalId, offset, data }`
(ephemeral, through every hub), then `code.terminal.exit`; the action `code.terminal.attach { projectId, terminalId,
fromOffset }` is answered on that one connection (`RealtimeActionContext.reply`) with the replay, `code.terminal.reset`
first when the log no longer reaches back that far, or `code.terminal.gone` (not this person's, or in another process).

In the app, the kit's transport (`createRealtimeTransport`, `packages/ui/src/transport/realtime.ts`) does the
bookkeeping over a host's `RealtimeLink`: each channel remembers the end of the last event it delivered, drops a repeat,
asks again on a gap, re-attaches every channel when the connection is back and sends actions made while it was down
once it is. Every implementation passes one suite, `packages/ui/src/adapters/conformance/realtime.ts`: the kit's
transport over an in-memory link (`packages/ui/src/transport/realtime.test.ts`).
The app's link is `src/app/code/terminal/terminal-link.ts` (channel `terminal:<projectId>:<terminalId>`; shared with the machines panel's SSH terminals, `projectId` `machine.<id>`). <!-- feature: code -->

<!-- feature: code -->

The browser walk's terminal leg cuts the engine's connections twice while the shell prints (`walk-server.ts`,
SIGUSR2); the server-mode terminal-resume test is archived with server mode.

<!-- /feature -->

## Security model

Enforced by every host (`createToolHost` for the TypeScript hosts) and proven by the conformance suite:

1. **Root grant and confinement.** Paths are normalized lexically (`normalizeRelative`: `..` above the root,
   absolute paths elsewhere → `outside_root`), then resolved component by component through symlinks by the host's
   file system; a resolution that ends outside the root is refused, dangling links included, and writes open with
   `O_NOFOLLOW` where the platform has it. Symlinks are listed (flagged `outsideRoot`) but never followed by walks.
2. **Protected paths.** `.git/` is never touched by the file tools (writing hooks or config would run code), plus
   configured globs such as `.env*` (`ProtectedPaths`).
3. **Commands.** `CommandPolicy`: deny patterns (`DEFAULT_DENY_PATTERNS`: `sudo`, `rm -rf /`, `curl … | sh`, …) refuse
   a command in every mode, matched on each segment of a compound line; allow patterns (`npm test:*`) skip the
   prompt only when every segment matches and nothing is hidden in a substitution. Git refs that could be options
   are refused (`isSafeRefName`); git runs with an argument array, never a shell, and without the repository's
   hooks unless the host opts in. A deny rule may carry its source (`DenyRule`: `built-in`, `machine`,
   `project`), and the refusal then says whose it is; an SSH machine's owner lifts built-in patterns on it and adds
   their own (the machine's Commands in Fleet; `withoutBuiltIn`, `withDeny`).
4. **Environment scrubbing.** `EnvPolicy`: commands get an allowlisted base (PATH, HOME, locale, temp, the Windows
   system variables), what the call asked for, and the host's passthrough names; a secret-looking name (tokens,
   keys, passwords, cloud credentials, the SSH agent) never passes unless the host passes it through by name.
5. **Output cap and timeouts.** A command is stopped (its whole process group) at `maxOutputBytes`, its timeout or a
   cancel.
6. **Permission modes.** `PermissionGate`: `plan` reads only; `ask` asks for edits, commands and git changes;
   `acceptEdits` writes without asking; `bypass` (opt-in per host, `allowBypass`) runs everything that policy
   allows. Every prompt offers `allow_once`, `allow_session` (an edits rule, a command prefix, or a tool) and
   `deny`; nobody to ask means `permission_denied` (`no_prompt`).
7. **Audit.** One `AuditEntry` per decided call — tool, target (path or `redact`ed command line), mode, decision
   and outcome — never contents, outputs or environment values (`MemoryAuditLog`, `jsonlAuditSink`).

Tests: `packages/tool-host/conformance/suite.ts` (escapes, symlinks, dangling links, protected paths, denied
commands, scrubbing, the output cap, timeouts, cancellation, every mode, the audit log) runs against the in-memory
host, the Node host, the Node host over the wire, a real `tool-host` process over stdio and the Rust host
(`packages/tool-host/conformance/stdio.test.ts`, `rust.test.ts`). Known limit: a local process racing renames inside the project
between the check and the operation is out of scope; the host guards against the model, not a hostile local user.

## Local mode (the desktop app's tool host)

Capability `code.localMode` (desktop only, default off; turning it on: [enable local mode safely](recipes/enable-local-mode-safely.md)).
The desktop app runs client-hosted sessions itself, on a folder the user granted:

```text
  webview (src/app/code/local)                    Rust (src-tauri)
  runLocalTurn ── sendCodeMessage ──▶ backend     local_mode.rs: 11 commands (capabilities/local-mode.json)
       ▲   tool.request ◀─────────────┘                │ grant: native folder picker (tauri-plugin-dialog,
       │   Platform.localTools.call ── invoke ─────────▶│   from Rust; the webview never names a path)
       │   ◀── result ── submitCodeToolResult           ▼
       │                                         tool-host crate: ToolHost on the granted folder
  permission prompts ◀── ipc::Channel ◀────────── gate (ask / acceptEdits / plan), audit JSONL
  terminal output    ◀── ipc::Channel ◀────────── portable-pty
```

- **The Rust host** (`src-tauri/tool-host`, crate `app-tool-host`, no Tauri dependency): protocol v1 with the same
  security model as the Node host — confinement through symlinks (resolved component by component, dangling links
  included, writes with `O_NOFOLLOW`), `.git/` and configured globs protected, the deny list, environment scrubbing,
  commands in their own process group (timeout, cancel, output cap kill the tree), terminals through portable-pty,
  git through the `git` CLI (argument arrays, `--no-verify` unless the folder's settings run hooks), JUnit/TAP test
  results, checkpoints, the permission gate and the audit log. Its `tool-host` binary serves it on stdio; the
  conformance suite runs every case against it (`packages/tool-host/conformance/rust.test.ts`: `pnpm
conformance:rust`, `docker/run.sh conformance-rust`, part of `rust-check` in CI).
- **The commands** (`src-tauri/src/local_mode.rs`): `local_folders`, `local_grant_folder`, `local_revoke_folder`,
  `local_configure`, `local_open`, `local_call`, `local_cancel`, `local_permission_reply`, `local_set_mode`,
  `local_audit`, `local_close` — each `async`, its work in `spawn_blocking`, streams through `ipc::Channel`, errors
  a content-free code. Granted to the main window on desktop only; no `dialog:*` or `fs:*` permission is granted
  (the ACL snapshot test asserts both). With the switch off (`brand.gen.json` `localMode`) every command answers
  `not-enabled`.
- **The grant**: per project, remembered in `<app data>/local-folders.json` with the folder's local settings (mode
  `ask` / `acceptEdits` / `plan` — never `bypass` —, the test command, `runGitHooks`), revocable (revoking closes the
  project's sessions). A filesystem root or the home folder itself is refused. Every decided call is appended to
  `<app data>/local-audit/<project>.jsonl`.
- **The app side** (`src/app/code/local`): `Platform.localTools` (`src/platform/tauri/local-tools.ts`, a lazy chunk);
  `runLocalTurn` runs a turn's `tool.request` events on the local host and posts the results; the host's permission
  requests become pending `permission_request` parts (`toPermissionPart`) answered on the local session, so the same
  part cards render them; Settings › Local folders grants, configures and test-drives a folder.
- **Native proof**: `tests/native/specs/local-mode.e2e.ts` (grant, approve the edit and the test run, the file fixed on
  disk and the tests passing; paths escaping the folder refused at the Rust boundary).

## Rendering parts

A coding reply is a `Message` whose parts include the agent parts: `plan`, `file_edit`, `command`,
`permission_request`, `test_run` and `checkpoint`. The UI library draws each with a card from one renderer registry
(`packages/ui/src/Code`, Wave 5B):

| `type`               | Card               | Built from                                                      |
| -------------------- | ------------------ | --------------------------------------------------------------- |
| `plan`               | `AgentPlanCard`    | `PartCard` + `TodoList` (a `StepList` for to-dos)               |
| `file_edit`          | `FileEditCard`     | `PartCard` + `DiffStat` + `DiffHunks` (with `HunkActions`)      |
| `command`            | `CommandCard`      | `PartCard` + `OutputLog` (following the live `code.output`)     |
| `permission_request` | `PermissionPrompt` | `PartCard` + `PermissionModeBadge`                              |
| `test_run`           | `TestRunCard`      | `PartCard` + `TestResults` (`TestSummaryLine` and the failures) |
| `checkpoint`         | `CheckpointCard`   | `PartCard`, Restore behind a `ConfirmDialog`                    |

- each part carries everything its card shows, with closed status unions the cards map to copy and tokens;
- `AGENT_PART_RENDERERS` is keyed by `AGENT_PART_TYPES` (`part.type` → card; a missing entry is a type error), and
  `AgentPartView` looks a part up there; parts update in place (`message.part` with the same index);
- every card action is one `AgentPartAction` passed to one callback. `AgentPartsProvider` supplies it (with the
  parts being sent, the session's permission mode, live command output by `streamId`, the diff and location
  openers, and per-kind `renderers` overrides: a team's own card for one kind, without editing the library); the
  glue sends it with `ApiClient.actOnCodePart(sessionId, action)` (a permission answer, an edit decision, a
  checkpoint restore; `stop` is the reply stream's cancel). Feature folders only wire data to the library cards;
- the chat timeline renders every agent part of a message through `AgentPartView` (after the tools, before the
  reply's text) while `CAPABILITIES.code.enabled` is on; without a provider the cards are read-only, so a plain
  chat shows a coding reply as a record. The Code tab wraps its timeline in `AgentPartsProvider`.

The workspace's other library parts — `CodeEditor` and `DiffView` (CodeMirror 6), `Terminal` (xterm.js), the
trees (`VirtualTree`, `FileTree`, `SearchResults`, `ProblemsList`, `TestResults`) and the chrome (`EditorTabs`,
`PanelTabs`, `StatusBar`) — are in [08 Components › Coding workspace](design-bible/08-components.md#coding-workspace).
The editor and terminal engines load in their own chunks on first mount, and style themselves through constructed
stylesheets so they work under the app's CSP (`tools/vite-plugin-csp-styles`).

<!-- feature: code -->

## The Code tab

`src/features/code` (behind `CAPABILITIES.code.*`; removed with `pnpm feature:remove code`, which keeps the
workspace's API and switches: the chat timeline, local mode and the CLI use them). Feature code is glue only: every
visual is a `packages/ui/src/Code` part ([08 Components › Coding workspace](design-bible/08-components.md#coding-workspace)),
and the patterns are in [10 Patterns › Coding workspace patterns](design-bible/10-patterns.md#coding-workspace-patterns).

```text
  CodePage ── ?project= ── ProjectWorkspace ── useWorkspaceBackend(project, host) ──▶ CodeWorkspaceBackend
                │                    │                                              server: createServerWorkspace
           ProjectList          WorkspaceView                                      local:  openLocalWorkspace
      (pick or create)   ├─ documents  createDocumentModel ─ useCodeDocument      (its own chunk)
                         ├─ agent      createAgentController ─ AgentPartsProvider
                         ├─ panels     useTerminals · useTestRun · useProblems
                         └─ layout     WorkspaceLayout (medium, expanded) │ PanelTabs review views (compact)
```

- **One backend per open project** (`CodeWorkspaceBackend`, `packages/ui/src/adapters/transport.ts`): files, search, git,
  terminals, test runs, the language server, file-change events and agent turns. The server one
  (`src/features/code/backend/server-backend.ts`) is the Code API plus ONE realtime subscription fanned out by
  stream id; the local one (`src/app/code/local/local-workspace.ts`) is protocol-v1 tool calls on the desktop app's
  Rust host. "Where the tools run" (a SegmentedControl in the header) appears when `code.localMode` is on and the
  project has a granted folder (Settings › Local folders). Leaving the tab, the project or the host disposes the
  backend: its terminals close, its runs are cancelled, the local host sessions end.
- **Local mode, two host sessions**: the user's own actions (save, search, commit, a terminal, a run) go to a `ui`
  session whose prompts are answered "allow once" (the user pressed for exactly that call; the host still confines,
  refuses denied commands, scrubs and audits); the agent's tool calls go to an `agent` session whose prompts are the
  user's, shown as `permission_request` cards (`hostPermissions`). There is no language server on the local side.
- **The agent conversation** (`createAgentController`, `src/features/code/state/agent.ts`): the newest session of the
  project whose `toolHost` matches the backend (or a new one in the project's mode), its history, one turn at a time
  through `backend.startTurn` (the reply's text streams into the markdown pipeline like a chat reply; its parts
  update in place), and every card action: the local host's own prompts answered on the host, a local checkpoint
  restored on the host, `stop` cancels the turn, the rest `ApiClient.actOnCodePart`. Checkpoints are the session's
  `checkpoint` parts (the Checkpoints view lists them; "undo the agent's last change" restores the newest).
- **Reviews**: an agent edit opens in the editor group as a DiffView with Accept/Reject per hunk (the same action as
  its card); a working-tree change as a read-only DiffView. Both versions are rebuilt from the file now and the
  hunks (`src/features/code/state/diff.ts`), so no extra endpoint is needed.
- **Language intelligence** (`code.languageServer`): the document model keeps the proxy's copy of each open file in
  sync (`code.lsp.open` / `change`, debounced / `close`); the editor asks for hover, completion and definition
  (`code.lsp.request`, answered by `code.lsp.response` within `LSP_TIMEOUT_MS`, else "nothing there"); diagnostics
  are fetched once and replaced per file as `code.diagnostics` arrives, feeding ProblemsList, the status bar's counts
  and the editor's lint markers. The backend's side: [add a language server](recipes/add-a-language-server.md).
- **Git hooks**: a commit (the tab's CommitBox, the agent's `git.commit`) runs the repository's hooks only when the
  project's `settings.runGitHooks` is on (default false: a hook is code from the repository). The tab's Project
  settings set it for the server's sandbox; Settings › Local folders sets the local folder's own.
- **Palette commands** (manifest `commands`): Go to file (`listCodeFiles`, the CommandPalette over paths), Run the
  tests and New terminal, each behind its switch, landing on `/code?do=…`; the page runs the command once on the
  open project (or the last one opened this session) and clears the param.

### Seams for multiplayer

Wave 5G (rooms, presence, several agents per project) plugs in without rewriting the tab:

- **The document model** is the editor's only way to read and write a file: `CodeDocumentModel`
  (`createDocumentModel`, `src/features/code/state/documents.ts`) and the `useCodeDocument` hook over it. A
  collaborative editor implements the same interface over a shared document per path (a Yjs `Y.Text` in a room
  keyed by the project and the path): `edit` applies to the shared text, `subscribe` fires on remote edits too,
  `save` writes the merged text; the CodeEditor binding for cursors goes beside it.
- **One agent controller per session**: `createAgentController` holds one session; a `SessionCoordinator` (planned) would hold
  several (each with its own backend: a worktree per session) and the views would take the one in focus.
- **One backend per host**: a branch-per-session host is one more `CodeWorkspaceBackend`.

<!-- /feature -->

## Implement a tool host

1. Speak the wire (`ClientMessage` / `HostMessage`): NDJSON over stdio is the simplest (`tool-host --root <dir>`
   is the reference: `packages/tool-host/src/node/cli.ts`).
2. Validate inputs exactly like `validateInput` (unknown fields refused), confine paths (lexically, then through
   symlinks on the real file system), apply the deny list, scrub the environment, cap output, enforce timeouts and
   cancellation, write an audit entry per call, and answer the closed error codes.
3. Run the conformance suite against it: add a factory that materializes the fixture in a temp folder and connects
   to your host over stdio (`spawnToolHost`), then call `defineConformanceSuite` with it (see
   `packages/tool-host/conformance/factories.ts`; `rustFactory` is the model for a host in another language: flags
   for the settings, the audit log read from its JSONL file, `--no-prompt` for "nobody to ask", `--check-config` for
   mode switches).

## Connect a real sandbox backend

The mock (`src/api/worker/mock/code-workspace.ts`) is the reference server: each project is a tool host, and each
endpoint is a tool call on it. A real backend runs the same protocol inside a sandbox (a container or microVM per
project, with the project folder as the root and no credentials in its environment), drives it over the wire, and
serves `src/api/contract/code.ts` ([api-contract › Code](api-contract.md#code)); the step-by-step is
[connect-a-sandbox-backend](recipes/connect-a-sandbox-backend.md).

## The mock agent

`runAgentTurn` in `src/mocks/code/agent.ts` plays deterministic scenarios over the protocol (text and edits in
`src/mocks/code/script.ts`, the sample project "tiny-math" in `src/mocks/code/sample-project.ts`): "fix the failing
test" (plan → read → checkpoint → edit → permission to run the tests → run → pass → summary), "add a multiply
function", "explain src/format.ts", "install the dependencies" (deny it: a denied permission), and "support hours
in formatDuration" (the new test keeps failing; after two attempts the agent stops and asks). It runs in the app's
mock backend and, through the SDK's `mockTransport`, in Node.
