# Language servers

The agent's language-server tools (ledger A5.4): go to definition, find references, hover, a file's symbols and
diagnostics, answered by a real language server the **tool host** starts for the project. Diagnostics of the files an
edit changed also reach the model by default, beside the edit's own result, so the model sees "this broke line 7" on
its next step without asking. Nothing here runs in the server's own process: a language server is a child of the tool
host, which already runs inside the project's sandbox or on its worker, with the same confinement as every other tool.

## The protocol: five tools in 1.4

Protocol 1.4 (`packages/tool-host/src/protocol/lsp.ts`, mirrored in `src-tauri/tool-host/src/protocol.rs`) adds only
tools; no frame or report changes, so a 1.3 peer keeps working and a 1.3 conformance case holds on a 1.4 host. The
version number itself has one owner (`packages/tool-host/src/protocol/version.ts`, the contract lane): until its bump
lands, both hosts say 1.3 in `hello` and announce the five tools in `hello.tools`, which is what a client checks.

| Tool              | Input                                                      | Output                                                                                                 |
| ----------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `lsp.definition`  | `path`, `line`, `column`                                   | `server`, `locations[]` (`path`, `range`), `outsideRoot`, `truncated`                                  |
| `lsp.references`  | the same, `includeDeclaration?` (default true), `limit?`   | the same                                                                                               |
| `lsp.hover`       | `path`, `line`, `column`                                   | `server`, `text` (Markdown or plain, null when nothing), `range`                                       |
| `lsp.symbols`     | `path`                                                     | `server`, `path`, `symbols[]` depth-first (`name`, `kind`, `range`, `selection`, `container`, `depth`) |
| `lsp.diagnostics` | `paths` (1 to 50), `waitMs?` (default 5000, at most 60000) | `files[]`: `path`, `etag`, `server`, `settled`, `diagnostics[]`, `truncated`                           |

Conventions, on top of every tool's (root-relative paths, the closed error set):

- **Positions** are 1-based lines and 1-based columns in UTF-16 units, exactly what `fs.grep` reports, so a grep
  match passes straight in. A range's `end` is exclusive, like LSP's.
- **Announced only with a server.** A host announces the five in `hello.tools` only when it has at least one language
  server configured; otherwise a call answers `unsupported`, as for any unannounced tool. The in-memory host never
  has one.
- **Reads.** All five are `read` tools for the permission gate: they run in every mode, Plan included, and never ask.
- **Never "no problems" by silence.** A file no configured server handles answers `unsupported` for the four queries,
  and appears in `lsp.diagnostics` with `server: null` and `settled: false`: nobody checked it. `settled: false` with a
  server means the wait ran out before the server reported on this content.
- **Caps** (the same on both hosts, `LSP_LIMITS`): 500 locations, 2000 symbols, 200 diagnostics a file, 8000
  characters of hover.

## Confinement

The dispatcher validates, checks the tool is announced and puts the call through the gate as for every tool. The
language-server code then borrows the file tools' own helpers rather than having rules of its own:

- an input path goes through `filePath` (`outside_root` for `..` or an absolute path elsewhere, `protected_path` for
  `.git/` and the host's protected globs) and is read through the host's file system, which follows a symlink only
  inside the root (`outside_root` for a source file that is a symlink to a file outside the project);
- a location the server answers outside the project (a library's `.d.ts` in a global folder, TypeScript's own lib) is
  left out and only counted in `outsideRoot`: no absolute path outside the project reaches the model;
- the server is started from the host's configuration, never from a model's input, without a shell, in the project
  folder, with the host's scrubbed environment (the same allowlisted base `cmd.run` gets), in its own process group
  on Unix so stopping the host stops it and whatever it started (tsserver).

## Answers describe the files as they are now

A language server holds its own copy of each file it was told about, so the risk is an answer about a copy older
than the disk. Before every call the host:

1. reads the queried file as it is now and, when its etag differs from what the server holds, sends the whole text
   (`didOpen` the first time, a full `didChange` with a new version after);
2. does the same for every file the server holds open and every file the host itself changed since (a write, an
   edit, a move, a delete, a restore: the dispatcher's record of what it touched is reported to the language servers),
   so a definition in a file the agent just edited lands on its new line;
3. after handing a query new content, waits (at most 15 s) for the server's first report on it: a cold tsserver
   answers a definition with the import alias until it has loaded the project.

Diagnostics count only from a publish the server made **after** the last sync of that file, and of its version when
the server names one; then the host waits a short quiet period (400 ms) for the server's follow-up publish (tsserver
reports syntax first, then types). Every diagnostics answer carries the etag of the content it describes.

Known limit: a file the host never touched and the server never opened, changed by a command (a `git checkout` run
through `cmd.run`), is left to the server's own file watching.

## The two hosts

| Piece                    | Node host (`packages/tool-host/src/lsp/`)                                                                                           | Rust host (`src-tauri/tool-host/src/lsp/`)                   |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| JSON-RPC and framing     | `jsonrpc.ts` (`Content-Length` frames, server requests answered neutrally)                                                          | `client.rs`                                                  |
| One server               | `client.ts` (handshake, documents, the diagnostics store)                                                                           | `client.rs`                                                  |
| The project's servers    | `servers.ts` (by extension, started on first use, restarted after a crash)                                                          | `mod.rs` (`LanguageServers`)                                 |
| The five tools           | `tools.ts`, plugged into the dispatcher by `index.ts` (`lspDispatch`)                                                               | `mod.rs` (`LanguageServers::run`), `Input::Lsp` in `host.rs` |
| What the dispatcher sees | `dispatch.ts` only (the backend's `HostBackend.lsp`, from `languageServerHost`), so a host with no servers bundles none of the rest | `host.rs`                                                    |
| Shapes                   | `convert.ts`                                                                                                                        | `convert.rs`                                                 |
| Processes                | `node.ts` (child_process, no shell, process group)                                                                                  | `client.rs` (`std::process`, `process_group(0)`)             |

Configuring servers:

- **Node host:** `createNodeToolHost({ lsp: { servers } })`, or `lsp: false` for none. The default detects what the
  project itself installs (`typescript-language-server` in its `node_modules/.bin`); a sandbox image or worker with a
  server on `PATH` passes `detectLanguageServers(root, env, { searchPath: true })`. A host never picks up a stray
  global server by accident.
- **Rust host:** `--lsp-server '<json>'` (repeatable: `id`, `extensions`, `command`, `languageIds?`,
  `initializationOptions?`) and `--lsp-detect` (node_modules/.bin, then `PATH`); `HostConfig.lsp_servers` in process.
  The desktop app's local mode does not turn it on yet.

Today's detected server is TypeScript and JavaScript (`typescript-language-server`, Apache-2.0, this repo's dev
dependency for the parity suite). Any stdio language server works through the JSON spec; detection for more
languages (pyright, rust-analyzer, gopls) is a list, not new code.

## In the agent runtime

- **The `lsp` tool folder** (`packages/agent-runtime/src/tools/lsp/index.ts`, offered by the Code profile):
  `lsp_definition`, `lsp_references`, `lsp_hover`, `lsp_symbols`, `lsp_diagnostics`, each one host call
  (`gatedBy: 'host'`), read-only. A host with no language server makes each answer `gap` with "use grep and read_file
  instead", never an empty list.
- **Diagnostics after edits** (`packages/agent-runtime/src/tools/lsp/after-edit.ts`, called by the loop after every
  tool step): when a step
  changed files and the host announces `lsp.diagnostics`, the step's result becomes `{ result, diagnostics }` with the
  errors and warnings of those files, at most 30 lines (such as "src/main.ts:7:30 error TS2345 Argument of type …"), plus which files no server
  checks and which were still being checked. It never fails a step: a refusal or a failure leaves it as it was.
- **The setting:** on by default; a host turns it off for a session's ports with
  `attachHostExtension(ports, LSP_SETTINGS, { diagnosticsAfterEdits: false })` (and may set `waitMs`).

## Proof

- `tests/parity/lsp/lsp.test.ts`: the cases on the Node host in process, behind the wire and the Rust host over
  stdio (`TOOL_HOST_RUST_BIN`) against a fixture TypeScript project: definition and references at their exact
  file:line:column ranges, hover and symbols, a planted type error (TS2345) after an edit and gone after the fix,
  answers against the file as it is now, `..`, symlinks and protected paths refused, a location outside the project
  counted and never shown, no announcement without a server.
- `tests/parity/lsp/runtime.test.ts`: a scripted model plants the error with `edit_file`, and the tool result in its
  next request carries it; with the setting off, it does not.
- `tests/parity/lsp/mutants.ts`: stale snapshots (both kinds), an outside location answered, the path check skipped,
  the capability announced without a server, the after-edit hook unwired, and the Rust host's own three; each must be
  caught. `tests/parity/lsp/t1.sh` runs all of it with the Rust host's fmt, clippy and tests.

## Provenance

The client is written for this repo from the LSP specification. OpenCode's language-server client (MIT) was the
design's named candidate to lift (§ Head start); none of its code was copied, so no notice is owed for it. The
parity suite runs `typescript-language-server` (Apache-2.0) and its `vscode-jsonrpc` / `vscode-languageserver-protocol`
dependencies (MIT) as dev dependencies only; nothing of them ships.
