# The app: storage and the process model

The app runs on one person's own machine, with no server and no account: SQLite in the app folder, the engine
in-process, and tool-host on that person's own folders. It runs from the desktop app, the command line and
`cuck serve`, which share one engine per app folder. This is the only mode since 2026-11-17 (the owner); the server mode it grew beside, with accounts, organisations and
Postgres, is archived on the branch `archive/server-mode` (ledger L.1, stripped in L.11 to L.13). This
page records how the app stores data and which process runs the engine in each host. The process model is the
decision W1 plan § 5 risk 5 asked for, made 2026-11-12 by lane CC3.

## Storage

| What           | How                                                                                                                                   |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL` | `sqlite:<file>` (the desktop app: `<app folder>/cuck.db`), never on NFS/SMB/FUSE (refused by `statfs`)                                |
| Driver         | Kysely over `node:sqlite` (`server/core/db/sqlite.ts`): WAL, `synchronous=NORMAL`, foreign keys on, a FULL checkpoint at a clean stop |
| Transactions   | one writer and a pool of readers: a request's handle is lazy (writer at its first write); `transaction` eager, `withTenant` lazy      |
| Who is asking  | `server/features/auth/local.ts`: one fixed person, no sign-in (see The guard below)                                                   |
| Modules        | `LOCAL_MODULES` in `server/features/index.ts`, in migration order                                                                     |
| Jobs           | the `jobs` table and the `JobWorker`, claimed with one `update … returning` (one writer)                                              |
| Keys           | one app secret in the vault; every other key derives from it (The app secret, below)                                                  |

The storage port is `server/core/db/port.ts`, with `createDb({ url })` returning a `DbHandle`. Its members are `db`,
`transaction`, `withTenant`, `scope`, `read`, `backup`, `migrate`, `pendingMigrations`, `ping` and `close`, plus the
guard's `reportGuard`, `strictHolds` and `watchIo`.

**One migration set.** Each migration file is plain SQLite. Defaults are written as `(expression)`; `now()`,
`gen_random_uuid()` and `char_length()` are registered on the connection; type names such as `uuid`, `timestamptz`
and `jsonb` are accepted as declared types. Migrations written for both engines before L.13 kept their files, so an
app folder migrated before then gets its stored checksums rewritten once (`server/core/db/stripped-checksums.ts`)
rather than its migrations edited.

**Type-faithful reads.** SQLite answers through the column's declared type:

- `timestamptz` comes back as a `Date`.
- `jsonb` comes back parsed.
- `boolean` comes back as a boolean.

Parameters are converted on the way in: a `Date` becomes ISO text, a boolean becomes 0/1, and objects become JSON.
ISO text orders like the instants it names, so `run_at <= now()` and keyset cursors work.

**One writer, several readers (2026-11-25).** A file database has one writing connection and up to four read-only
ones (`server/core/db/sqlite.ts`). A `select` outside a transaction runs on a reader and, in WAL, never waits on a
write; writes run on the writer under its lock (`BEGIN IMMEDIATE` … commit). A request's `ctx.db` is LAZY: reads on
the readers, the writer from its first write until the handler ends (`ctx.tenant` and `withTenant` alike);
`transaction(db, fn)` begins it there (a check and its write, atomic); `ctx.read(fn)` is a reader's snapshot. **The
rule:** no file IO, network, model call, process, sleep or wait on another chain inside a write transaction: do the
slow work first, then write. `server/core/db/connection-guard.ts` reports a hold over 2 s with where it began
(`STRICT_DB_HOLDS`, on in the tests, fails it), a wait for the writer over 2 s (fails at 10 s), refuses at once a
root-handle write from a chain holding the writer, and reports a root read there. Rate limits count in memory. A copy
of the database is `DbHandle.backup(file)` (online, from a reader), never a file copy or `VACUUM INTO`. `:memory:`
keeps one connection. The hang hunter (`server/core/http/hang-hunter.test.ts`, late gate) probes every endpoint and
tool; `HUNT_IO_REPORT=<file>` makes every server test one (`server/test/harness.ts`).

**The modules.** `server/features/index.ts` › `LOCAL_MODULES` is the one list. Among them:

- the local identity, `settings`, `storage`, `code-projects`, `code`, `lanes`, `co-editing`, `lan` and
  `project-folders`;
- `realtime`, `notifications`, `approvals`, `accounts`, `ledger`, `models` and `sessions`, with the engine in-process
  (L.4; see the Process model below);
- the machines, the fleet, the sandboxes, the runs, SSH targets and the sandbox egress log (L.8);
- `chat`, `memory` (with `memory-documents`), `mcp`, `skills`, `hooks`, `tool-library` and `mcp-servers` (L.5): local
  vectors stand in for pgvector (a Float32 BLOB per note, ranked in process by cosine and by BM25:
  `server/features/memory/local-store.ts`), the MCP endpoint answers on loopback with the launch token as the local
  person (`server/features/mcp/local.ts`), and outside MCP servers start where the agent's commands run
  (`server/features/mcp-servers/access.ts`; proof `server/features/memory/verify-local-memory-turns.test.ts`);
- workflows, the work queue, triggers, the supervisor, the spend tripwire, check-budget, done-definitions, attention
  and briefs (L.6);
- previews, project secrets, imports, forks, starters, best-of-n, evaluations, governance, coordination, progress,
  help, knowledge, files, uploads, backups, safety scans, capability gaps, cost reports, audit, flags, integrations and
  lifecycle (L.7). A live preview with no sandbox runner proxies to the project's dev server on this machine
  (`server/features/previews/local-live.ts`), still at its own opaque origin;
- the engines (Claude Code, OpenCode), the deploy desk, incidents and the runner's link (L.9);
- the LAN swarm and the app link (L.23, L.19).

**The guard** is what keeps the engine to its one person. It is in `server/features/auth/local.ts`:

- **The principal is fixed.** Nothing in a request can make it anyone else. Internally the person belongs to one
  hidden organisation id (`LOCAL_ORG_ID`), so no table's `org_id` had to be migrated; nothing shows it.
- **The Host must be a loopback name.** This refuses DNS rebinding.
- **The launch token.** When `LOCAL_TOKEN` is set, every request must carry `Authorization: Bearer <LOCAL_TOKEN>`,
  compared in constant time.
- **Listening on a port.** `core/server.ts` refuses to listen on anything but loopback (`HOST` defaults to
  `127.0.0.1`), and refuses to listen without a token. The LAN page and the worker gateway are separate listeners
  with their own gates ([the LAN page](lan-page.md), [machines](machines.md)).

The proof is `server/core/auth/verify-local-principal.test.ts` (L.12): every kept route resolves the one fixed person
whatever the request's headers say, and answers 401 without the launch token, with a wrong one or from a foreign Host;
its mutants (a person id honoured from a header, `withTenant` still setting a scope) are caught.

## Process model: one engine, in Node, in every host

**Decision.** The app runs one TypeScript engine, in Node, in every host. There is no second engine in Rust,
and there is no engine in the webview.

- **CLI** (`cuck`) and **`cuck serve`**. The engine runs in the CLI's own Node process: `buildApp(LOCAL_MODULES)` on
  `node:sqlite`, bound to `127.0.0.1` with a per-launch `LOCAL_TOKEN`, so the desktop app or a second CLI can attach
  to it (§ One engine per app folder).
- **Desktop app** (Tauri). The engine runs in a **Node sidecar**. The app bundles a Node runtime and the server, then
  starts it at launch with:
  - `HOST=127.0.0.1` and `PORT=0`
  - a fresh 32-byte `LOCAL_TOKEN`
  - `DATABASE_URL=sqlite:<app data>/cuck.db`
  - `PROJECTS_ROOT=<app data>/projects`

  The sidecar reports its port on stdout. The webview talks to it through the same HTTP and WebSocket client every
  host uses. The token is handed to the webview over Tauri IPC; it is never put in a URL or in storage. The
  app stops the sidecar when it quits. Tools still run on the person's granted folders, as they do today:
  `src-tauri/src/local_mode.rs` and the Rust `app-tool-host`.

**Why not the plan's recommendation (a Kysely dialect over the Tauri SQL plugin, with the engine in the webview).**
Five reasons:

1. **Transactions.** `tauri-plugin-sql` is a thin wrapper over an `sqlx` pool. Its JavaScript `Database` exposes
   `execute` and `select` on the pool, and has no `begin`/`commit` that pins one connection. Projects that needed
   transactions added their own Rust commands that hold an open transaction by id. Every write in this server that
   must be atomic would then need custom IPC:
   - the outbox enqueue
   - the claim
   - the migrations
   - the project create that makes a folder or rolls back

   A Kysely driver over per-statement IPC cannot offer them honestly.

2. **One engine.** The server is Node: Fastify routes, `node:fs`, `node:crypto`, the job worker, the migrator. Putting
   the engine in the webview means a browser-safe build of all of it. That is a second engine in all but name, and the
   thing the plan says never to build.
3. **Secrets stay out of the webview.** Vendor keys (A1c.5's credential store) and tool output stay in the sidecar
   process, never in page JavaScript where an injected page or a plugin could read them. Model APIs are called from
   Node, so there are no CORS workarounds (Anthropic's `dangerous-direct-browser-access`).
4. **Long work survives the window.** Agent runs and background jobs (memory extraction) keep going when the webview
   reloads or a window closes. In the webview they would die with the page.
5. **The client is the same in every host.** The desktop app, the CLI-served engine, `cuck serve` and the LAN page all
   speak the one HTTP contract (`src/api/worker/http`). The desktop app gains no second transport to test.

**Costs, accepted:**

- **Bundle size.** The bundle grows by a Node runtime per platform, about 40–60 MB. Packaging is part of A1.17 (CC5):
  a pinned Node 24 binary as a Tauri `externalBin`, signed with the app on Windows.
- **Start-up.** The sidecar takes a few hundred milliseconds to start; the app's first paint does not wait for it.
- **Lifecycle code.** The app owns the sidecar's lifecycle:
  - start it at launch
  - restart it if it crashes, with a backoff
  - stop it when the app quits
  - stop the other copy when a second instance starts (the existing single-instance plugin hands over to the first)
- **A port on loopback.** This is contained by the guard: loopback only, a launch token, and the Host check. No other
  program on the machine can call the engine without the token. The token is written only to the app folder's 0600
  attach file (§ One engine per app folder).

**Where it lives: `src-tauri/src/engine.rs` (A1.17, written 2026-11-12).** The launcher is its own module, so
`local_mode.rs` (the granted-folder commands) is unchanged.

- **Start.** A supervisor thread starts the engine when the app is ready. It never blocks the first paint.
- **Environment.** It sets `HOST=127.0.0.1`, `PORT=0`, a `LOCAL_TOKEN` (32 bytes from the OS random
  source, new at every launch), `DATABASE_URL=sqlite:<app data>/cuck.db` and `PROJECTS_ROOT=<app data>/projects`. It
  passes no `SERVER_SECRET` (and removes one it inherited): see "The app secret" below.
- **The app secret (L.2).** The engine keeps ONE secret per app folder in a vault, made at the first launch
  (`server/core/secrets/app-secret.ts`, called by `server/main.ts`): the OS keychain on a desktop (the Linux Secret
  Service through `secret-tool`, the Windows Credential Manager; the value travels on stdin/stdout, never argv), else
  `app-secret.key` (0600) beside the database. `app-secret.json` records which one holds it, and a later launch reads
  only from there, so a session without its keychain stops with an error instead of making a second secret. Every key
  derives from it with HKDF and a label of its own (`server/core/secrets/app-keys.ts`: share links, webhooks, uploads,
  project secrets, credentials, the hub link), so what one launch signed or sealed the next still opens. Only
  `LOCAL_TOKEN` is per launch. A `SERVER_SECRET` from the environment is used as the app secret instead (tests,
  `LOCAL_VAULT_DIR` moves the vault, `LOCAL_VAULT_STORE=file` skips the keychain). Proof:
  `server/core/secrets/verify-app-secret-relaunch.test.ts`.
- **Ready line.** The engine's entry point prints `engine-ready port=<n>` on stdout in local mode. The launcher reads the
  port from that line and drops all other engine output, so nothing the engine logs reaches the app's log.
- **Crash.** A crashed engine is restarted with a backoff (0.5 s doubling to 30 s, reset after a run of a minute). After
  eight quick failures in a row it gives up and `local_engine` answers `engine-unavailable`. The token stays the same,
  the port may change, and `local_engine` always answers the current one.
- **Exit.** The engine is killed when the app exits.
- **The webview.** `local_engine()` returns `{ port, token }`, wrapped as `Platform.localEngine.endpoint()`
  (`src/platform/tauri/local-engine.ts`), plus the window's press key (`press`) when the engine said one on the pipe
  (`engine-press key=<hex>`, before `engine-ready`): what makes a press on a hub card the person's
  ([app-link-23.md › Who may press](app-link-23.md#who-may-press)). CSP `connect-src` gains `http://127.0.0.1:*` only while
  `CAPABILITIES.code.localMode` is on.
- **Where the engine comes from.** A release build runs only what it ships: `<binary>-node` next to the executable
  (Tauri `externalBin`) and the server tree in the resources (`engine/boot.ts`, see The release bundle). Debug and E2E
  builds also honour `CUCK_NODE` and `CUCK_ENGINE_ENTRY`, which is how `tests/native/specs/engine.e2e.ts` runs it.

### One engine per app folder (L.10)

The CLI, the desktop app and `cuck serve` all run the same engine on the same app folder (the desktop app's data
folder; the CLI resolves the same one, `packages/cli/src/engine/paths.ts`, or `<PREFIX>_APP_DIR`). Only one of them
boots it (`server/core/app-folder`):

- **The lock.** The first launcher creates `engine.lock` (O_EXCL, 0600) naming its pid, its start time (Linux:
  `/proc/<pid>/stat`), an instance id and its version. A lock whose pid is gone, or whose pid now belongs to a process
  that started at another time, is stale and is taken over (a second O_EXCL file guards the takeover, so nobody deletes
  a lock made after they judged the old one). On Windows no start time is read: a live pid whose engine never answers
  past the boot grace is taken for stale.
- **The attach file.** Once it listens, the holder writes `engine.attach.json` (0600, written whole): the port, the
  launch token, its pid, the instance id, its version and the modules it runs. A later launcher waits for the attach
  file of THAT holder, checks the engine answers `GET /v1/auth/session` with the token, and uses it instead of booting
  a second engine. The holder removes both files when it stops; a SIGKILL leaves them, and the next launcher takes over.
- **The desktop app** still starts its sidecar. On a held folder the sidecar prints
  `engine-attach port=<n> token=<t>` on the app's pipe instead of `engine-ready`, and lives as long as the holder; the
  supervisor publishes that endpoint, and starts the next run (which then holds the folder) when it goes.
- **`cuck serve`** holds the folder and runs the engine in its own process until Ctrl+C; on a held folder it says
  which engine runs and exits. **`cuck mcp`** is an MCP server on stdio that forwards every message to the engine's
  `POST /mcp` with the token (an event stream's messages too), starting an engine when none runs.
- **The CLI** (a plain `cuck`, or `--server local`, the default since L.15) boots the folder's engine or attaches to
  it, and reaches it over loopback with the token. The CLI's old `<state>/local.db` is moved into the engine's database once, on the first launch
  that finds it (`packages/cli/src/local/migrate.ts`: projects, sessions, turns and the ledger, ids kept; a marker row
  `cli_local_db_imports` in the same transaction, so a second launch moves nothing), and is never written again.
- **Versions.** A launcher attaches only to an engine of its own version (the attach file's `version`); another is
  refused with both versions named, and the running engine is left alone. The CLI carries the lock and attach code
  itself, so a CLI with no server tree beside it can still attach (it only cannot boot one).
- **The log.** An engine booted by a terminal launcher writes its JSON log to `<app folder>/logs/engine.log` (0600,
  appended; `ENGINE_LOG_LEVEL` sets the level), never to the terminal.
- **One process, one set of queues.** Admission (the memory guard's queue, the fleet's) lives in the engine's process;
  with one engine per folder that is one queue per folder.

Proof: `packages/cli/test/one-engine.test.ts` (real processes and engines: attach, `cuck mcp` on the real catalogue, a
SIGKILLed holder taken over, a plain `cuck -p` turn on its own engine with no `local.db`, another
version refused; the mutants `noLock`, a world-readable attach file and `anyVersion`),
`packages/cli/test/local-db-migration.test.ts` (moved once, ids and settings kept; the old path's `local.db` as the
negative control; the mutant `importTwice`) and `server/core/app-folder/app-folder.test.ts`.

### The release bundle

A build with `CAPABILITIES.code.localMode` on (the default since L.15, brand-synced into `src-tauri/brand.gen.json`)
carries the engine; a build with it off (the template's mock-only shape) carries nothing extra. `scripts/native/engine-bundle.ts --target <rust triple>` stages it
and prints a `tauri build --config` overlay; the release builders call it through `docker/lib/engine.sh`
(`docker/lib/builder.sh` for the .deb, .rpm and the Windows NSIS cross-build). `ENGINE_BUNDLE=1` forces it, `ENGINE_BUNDLE=0` leaves it out.

- **The runtime.** The pinned Node 24 for the target (`scripts/native/engine/node-dist.ts`: nodejs.org's own archive,
  checked against its SHASUMS256) becomes the `externalBin`
  `<binary>-node`, so it lands next to the app's executable (`/usr/bin`, the install folder) and a
  package never installs a bare `node`. Its licence goes into the tree as `NODE-LICENSE`.
- **The tree.** The resource `engine/` holds the server's own files, read from the checked-in list
  `scripts/native/engine/bundle-list.json`, the server's production dependencies as a flat `node_modules` (no symlinks: Tauri copies
  resources file by file), the workspace packages under `packages/<name>/` with a `workspace-packages.json` map
  (`packaging/engine/resolve.ts`: Node refuses to strip types under `node_modules`), and the entry
  `packaging/engine/boot.ts`. The tree is the same for every target: a compiled addon in it is refused at staging
  (`tests/node/engine-bundle.test.ts`).
- **The lifeline.** The app holds the engine's stdin (`ENGINE_PARENT_PIPE=1`). When the app quits, crashes or is
  killed, the pipe closes and `boot.ts` stops the engine as on SIGTERM, then exits regardless after five seconds. That
  is how the engine stops with its app on Windows too, where there is no parent-death signal.
- **The UI talks to it.** `src/app/local-engine.ts` asks `Platform.localEngine` for `{ baseUrl, token }` at start
  and hands it to the API worker (`src/api/worker/local-engine.ts`), whose `HttpBackend` then sends every request to
  `http://127.0.0.1:<port>` with the launch token as its bearer. Only a loopback http URL with an explicit port and a
  64-hex token is accepted. The webview is another origin than the engine, so the launcher gives the engine
  `CORS_ORIGINS` = the app's own webview origin (`tauri://localhost`, `http://tauri.localhost` on Windows) and no
  other. The app-ready line gains `engine=ready|failed`.

Proof, per platform: `scripts/native/engine-smoke.ts` runs a staged or installed tree the way the launcher does (the
ready line, `/readyz`, the local session with the token, refused without it, with a wrong one and under a foreign
Host, CORS for the webview's origin only, the stdin lifeline). The package smokes require `engine=ready` and the engine dying with its app when a build
carries the engine: `docker/lib/smoke-linux.sh` (the .deb and .rpm in fresh containers). Windows has
`scripts/native/windows/engine-install.sh`: the launcher's unit tests (`app-shell-tests.exe engine::`, real processes)
and `engine-install.ps1` (silent per-user install, the installed runtime and tree, the installed app starting its
engine as a child, the engine stopping when the app is killed, uninstall, a clean footprint), both in Session 0
through the job queue, so neither needs the desktop.

## Serving the page on your network (A1.20, L.17)

The app (the desktop app or `cuck serve`) can optionally serve its web page on the person's own network, so a phone on the same Wi-Fi opens
it: two listeners on the interface the person picks, a relative API base, realtime and previews through them, an
optional password, and the page turning off when the machine moves to another network. See
[the LAN page](lan-page.md).

## The window on a server (the relay)

The desktop window can work on another computer running the app (a home server running `cuck serve --lan`) instead
of this one: Settings › Where this window works ([the recipe](../recipes/connect-the-desktop-app-to-a-server.md)).
The window keeps its own page, `tauri://localhost`, so its IPC, capabilities, CSP and navigation guard do not change
and no remote origin gets IPC. What changes is the sidecar: with a server chosen, `src-tauri/src/engine.rs` runs the
relay (`server/core/remote/main.ts`) in place of the engine, under the same supervisor, token, loopback and lifeline.
It prints `engine-ready port=<n>` as the engine does, so `local_engine` and the API worker need nothing new.

- **Pinned TLS.** The relay speaks HTTPS to the server's LAN gateway only after the connection presented exactly the
  certificate the person checked (`pinnedSocket` in `packages/cli/src/worker/pin.ts`). A changed certificate is
  refused (`server-certificate-changed`), never accepted, and the settings say so.
- **The credential.** The password goes once to a short-lived Node process's stdin (`remote_connect`); the relay
  keeps only the gateway's session cookie, in an owner-only file (`server/core/remote/session-file.ts`). The server
  keeps its sign-ins in its database, so a restart keeps the window signed in; when one ends (30 days, a password
  change, the page off) the relay reports `signed-out`, and the window shows "Signed out of" the server with Sign in
  again instead of every panel's error (`src/app/server-access`).
- **Only the app's page.** The relay checks the launch token on every request, sends CORS for the webview's origin
  only, reads the realtime socket's first frame and lets it on only with the token (then without it), and never
  forwards the app's token, cookies or Origin. `/v1/lan` is refused, as the server's gateway refuses it.
- **Switching.** `remote_connect` and `remote_disconnect` restart the supervisor (`Engine::restart`) and the window
  reloads. The choice is `server.json` in the app's config folder (`src-tauri/src/remote.rs`).

**Fallback, if the sidecar proves unworkable on a platform** (code signing, or an app-store sandbox):

- A1.17 narrows to "the desktop app runs with in-memory state".
- The SQLite journal becomes a sub-line of A2.2 (W2), stated on the ledger line.

No such platform is known today. The desktop app this one grew from already ships unsandboxed on Windows and Linux.

## Not done here

- **The ExperimentalWarning.** `node:sqlite` prints one on Node 24. Recorded as Intake.
- **The engine in-process.** Sessions run in the app's own process with a journal, resume and drain: see
  [The engine](engine.md) § The engine in-process.
- **Comments.** Some code comments and migration comments still name Postgres, `MODE=local` or server mode; the
  migrations keep them because their checksums cover the whole file.
