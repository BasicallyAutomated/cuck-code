# Connect a sandbox backend (coding workspace)

The coding workspace's server side: projects whose files live in a sandbox, agent sessions whose tools run there,
terminals, test runs and a language-server proxy. Background: [coding architecture](../coding-architecture.md). The
mock (`src/api/worker/mock/code-workspace.ts`) is the reference implementation: read it next to these steps.

<!-- feature: code -->

The app's side of all this is the Code tab (`src/features/code`,
[coding architecture › The Code tab](../coding-architecture.md#the-code-tab)): a backend that serves the contract
below makes it work unchanged, with the chat timeline's agent parts and the CLI.

<!-- /feature -->

## Steps

1. **One sandbox per project.** A container or microVM with the project folder as the only writable mount, no
   network by default, and no credentials in its environment (the host scrubs what a command sees, but a sandbox
   should not hold secrets at all).
2. **Run a tool host inside it.** The Node host is ready: `node packages/tool-host/src/node/cli.ts --root /project
--mode bypass --allow-bypass --test-command 'pnpm test'` serves the protocol on stdio (the server's own session
   gate decides permissions, so the sandbox host lets through what policy allows; confinement, protected paths and
   the deny list still apply). Drive it from your server with `spawnToolHost` or the same frames over a socket.
   Any other host must pass the conformance suite (`packages/tool-host/conformance/suite.ts`).
3. **Map the REST endpoints to tool calls,** as the mock does: the tree is `fs.list` (decorated with `git.status`),
   files are `fs.read` / `fs.write` with `baseEtag`, search is `fs.grep`, git is the `git.*` tools, terminals are
   `pty.*` (output as realtime `code.terminal.output` with offsets, resumable with `code.terminal.attach`, then `code.exit`), test runs are `test.run` (cases as `code.test`).
   Map tool errors to API errors as `TOOL_TO_API` in the mock does (`outside_root` → `forbidden`, a stale etag →
   `conflict`). "Go to file" (`listCodeFiles`) is `fs.glob` with `**/*` (`.gitignore` respected), filtered by the
   query's characters in order and capped at `limit`.
   **Git hooks:** run `git.commit` without the repository's hooks (`--no-verify`) unless the project's
   `settings.runGitHooks` is on (default false, `updateCodeProject` sets it): a hook is code from the repository,
   and it would run inside the sandbox on every commit the user or the agent makes. The Node host's
   `git: { runHooks }` option and the Rust host's folder settings do exactly this.
4. **Run the agent loop next to the model.** Give it the session's toolsets as tools; check each call against a
   per-session `PermissionGate` (its mode, its "allow for this session" rules), asking the user with a
   `permission_request` part and waiting for `respondCodePermission`; in `ask` mode propose edits as pending
   `file_edit` parts and apply only the hunks `decideCodeEdit` accepts; take a checkpoint (`checkpoint.create` with
   the paths about to change) before the first edit of a turn. Stream the reply as the chat streams do
   ([api-contract › Streaming](../api-contract.md#streaming-sse)), parts updated in place.
5. **Client-hosted sessions** (`toolHost: 'client'`): send each tool call as a `tool.request` event and wait for
   `submitCodeToolResult`; the client's host enforces the security model and asks its user. Refuse `bypass` for
   server-hosted sessions.
6. **Language intelligence:** run the project's language servers in the sandbox and proxy them: `code.lsp.open` /
   `code.lsp.change` / `code.lsp.close` keep documents in sync, `code.lsp.request` is answered by
   `code.lsp.response`, diagnostics are pushed as `code.diagnostics`. The proxy's checklist:
   [add a language server](add-a-language-server.md).
7. **Terminals and runs end with the tab:** the client closes its terminals (`closeCodeTerminal`) and cancels its
   runs (`cancelCodeTestRun`) when the user leaves a project, but a tab can also just disappear (a closed laptop):
   end a PTY nobody has written to or read from for a while, and every PTY of a session whose realtime connection
   has been gone longer than its resume window.
8. **Regenerate the OpenAPI file** when the contract changes: `pnpm contract:openapi`.

## Deployment notes

- **Isolation:** one sandbox per project (never per user: two users of one project share its files), on a runtime
  that confines the kernel too (gVisor, Firecracker, Kata). No host mounts besides the project volume, no service
  account token, no cloud metadata endpoint (block 169.254.169.254), egress off by default and opened per project
  only to the package registries it needs.
- **Limits:** CPU, memory and process caps per sandbox (a fork bomb or a runaway test stays inside), a disk quota
  on the project volume, and the tool host's own `DEFAULT_LIMITS` (output cap, timeouts) on top.
- **Lifecycle:** start a sandbox on the first request for its project, stop it after an idle period (no session
  streaming, no open terminal, no request), and keep the volume: files, `.git` and checkpoints survive a restart.
  Snapshot the volume before a restore and on a schedule; a checkpoint is a host feature, not a backup.
- **Identity:** every endpoint checks the user may access `projectId` (and the session's project) before it touches
  the sandbox; the realtime `code.*` actions too (a terminal's input, a language-server request).
- **Audit:** keep the tool host's audit entries (one per decided call, contents never included) with the user and
  the session; they answer "what did the agent run, and who allowed it".
- **Local mode** does not involve the sandbox at all: client-hosted sessions run their tools on the user's computer
  ([enable local mode safely](enable-local-mode-safely.md)); the server only streams the agent's turns.

## Remove the coding workspace

Turning it off is `CAPABILITIES.code.enabled = false` (the mock answers `unavailable`, the app makes no code
request, the Code tab has no nav entry and says it is off). To delete it: first the tab, `pnpm feature:remove code`; then remove `src/api/contract/code.ts`, `src/api/contract/agent-parts.ts` (and the agent part
members of `MessagePart`, `tool.request` in `StreamEvent`, the `code` stream kind and the `code.*` realtime
events and actions), `src/api/worker/http/code.ts`, `src/api/worker/http/agent-parts.ts`,
`src/api/worker/mock/code.ts`, `src/api/worker/mock/code-workspace.ts`, `src/mocks/code.mock.ts`, `src/mocks/code/`,
`src/app/code/`, `tests/unit/code/`, their lines in the composition files and `docs/api-contract.md`, the
`code` group in `config/capabilities.ts` and `scripts/check-capabilities.ts`, and `packages/` if nothing else uses
the tool host or the SDK; then `pnpm contract:openapi`.

## Tests to add

- Server behaviour: compare your answers with `tests/unit/code/api.test.ts` (the mock's), and validate
  them with the same schemas (`tests/unit/code/schemas.test.ts`).
- A new tool host: the conformance suite, through a factory of your own.

**Done when:** `pnpm verify` is green.
