# Enable local mode safely

Local mode lets the desktop app's coding agent work on a folder on the user's own computer, the way Cursor or
Claude Code's desktop app do: the model stays on your backend, and its tool calls (read, edit, run the tests, commit)
run on the user's machine through the app's Rust tool host. Background:
[coding architecture › Local mode](../coding-architecture.md#local-mode-the-desktop-apps-tool-host).

It is on by default since L.15 (`CAPABILITIES.code.localMode`: the release is local only, and its desktop app talks to
its own engine; `scripts/verify-release-defaults.test.ts` pins the release defaults). Read the threat model before you
ship a build of your own with it.

## Threat model

- **What runs where.** The agent's commands run as the user, on the user's machine, in the granted folder. They can
  do anything the user's account can do from there (install packages, start servers, delete files the folder holds).
  The server never touches the folder; it only sends tool requests and receives results.
- **Who we defend against.** The model and whatever steers it: a prompt injection in a README, an issue or a web
  page, a compromised or careless backend. Not a hostile local user or process (they already own the machine).
- **What the host enforces, whatever the server asks** (src-tauri/tool-host, the same rules as the Node host,
  proven by the same conformance suite):
  - **The folder grant.** The folder comes from the native folder picker that Rust opens; the webview cannot name a
    path (the grant command takes none, and no `dialog:*` or `fs:*` permission is granted). A filesystem root and
    the home folder itself are refused. Every path is confined to the folder lexically and through symlinks
    (dangling ones too); `.git/` and `.env*` are never touched by the file tools.
  - **Permission modes.** `ask` (default: edits, commands and git changes each need the user's yes), `acceptEdits`
    (edits without asking, commands still ask), `plan` (read only). `bypass` is not offered in local mode. The user
    answers in the app (`allow once`, `allow for this session`, `deny`); the prompts never leave the device, so the
    server cannot answer them.
  - **The deny list.** `sudo`, `rm -rf /`, `curl … | sh` and the rest of `DEFAULT_DENY_PATTERNS` are refused in every
    mode, inside compound command lines too. On an SSH machine, its owner may switch any of them off for that machine
    alone (Fleet › the machine › Commands).
  - **Environment scrubbing.** Commands get PATH, HOME, locale and temp variables, never tokens, keys, passwords,
    cloud credentials or the SSH agent socket.
  - **Limits.** Output caps, timeouts and cancellation stop the command's whole process group.
  - **Git hooks.** Commits skip the repository's hooks unless the user turns on "Run git hooks on commits" for that
    folder (hooks are code from the repository).
  - **The audit log.** One line per decided call — tool, path or redacted command line, mode, decision, outcome; never
    contents, outputs or environment values — in `<app data>/local-audit/<project>.jsonl` (0600).
- **What it does not do.** It is not a sandbox: an allowed command can reach the network and anything the user can.
  Keep `ask` as the default, and keep the deny list.

## Steps

1. **Turn it on.** Set `localMode: true` in the `code` group of `config/capabilities.ts`, then run `pnpm brand:sync`
   (it writes `localMode` into `src-tauri/brand.gen.json`, which the desktop commands read: without it they answer
   `not-enabled`). The web app ignores the switch: local mode needs the desktop app.
2. **Serve client-hosted sessions** on your backend: `startCodeSession` with `toolHost: 'client'`, `tool.request`
   events in the reply stream, `submitCodeToolResult` ([api-contract › Code](../api-contract.md#code)). The mock
   backend already does; [connect-a-sandbox-backend](connect-a-sandbox-backend.md) step 5 is the server side.
3. **Check the defaults** in `src-tauri/src/local_mode.rs`: the protected paths (`.env*`), the refused folders (a
   root, the home folder), the default mode (`ask`). Add deny patterns there (`config.deny`) if your users' tools
   need more; never remove the default ones.
4. **Try it:** the desktop app → Settings › Local folders → choose a folder for a project, set its test command, then
   "Try the agent on this folder" and ask it to fix the failing test (the sample project, tiny-math). The Code tab
   runs on the folder the same way: open the project there and pick "This computer" under "Where the tools run"
   (`src/app/code/local`: `openLocalWorkspace`, `runLocalTurn`).

## Backend checklist

- Never send a `tool.request` for a session the user did not start as client-hosted.
- Treat `submitCodeToolResult` output as untrusted user data (it is file contents from the user's machine): do not
  log it, and keep it out of other users' context.
- Expect `permission_denied` (the user said no, or `plan` mode) and `outside_root` / `protected_path` /
  `command_denied` results, and let the agent explain rather than retry blindly.

## Remove it for good

Delete `src/app/code/local/`, `src/platform/tauri/local-tools.ts` and `localTools` in `src/platform/types.ts` and
`src/platform/tauri/adapter.ts`, the `shell-local-folders` entry in `src/app/shell/settings-sections.ts`, the
`localMode` copy module (`src/copy/en/local-mode.ts` and its line in `src/copy/en/index.ts`), the tests
(`tests/unit/code/local-*`, `tests/native/specs/local-mode.e2e.ts`, `tests/fixtures/local-project.ts`), then
in `src-tauri`: `src-tauri/src/local_mode.rs` and its module, plugin and commands in `src-tauri/src/lib.rs`, the `local_*` commands in
`build.rs`, `capabilities/local-mode.json` (and its line in `tauri.e2e.conf.json`), the `tauri-plugin-dialog` and
`app-tool-host` dependencies, and update the ACL snapshot (`UPDATE_ACL_SNAPSHOT=1 docker/run.sh rust-check`). Keep
`src-tauri/tool-host` if you still want the Rust host's conformance run; otherwise drop it from the workspace. Last,
the switch.

## Tests to add

- A change to the host: the conformance suite against the Rust host (`pnpm conformance:rust`, or
  `docker/run.sh conformance-rust`), every case, the security ones included.
- A change to the commands or the capability: `docker/run.sh rust-check` (the ACL snapshot) and
  `docker/run.sh e2e-linux --spec tests/native/specs/local-mode.e2e.ts`.
- A change to the app side: `tests/unit/code/local-mode.test.tsx` and its off-state twin.

**Done when:** `pnpm verify` is green, and the tests above exist and pass.
