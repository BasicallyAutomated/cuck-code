# Work on a worker: sync, lanes, terminals, secrets and releases

What a paired worker does once a session leases it, and how its releases are signed. Pairing, the gateway, ceilings,
leases and placement are on [machines](machines.md).

## Sync and collect (A3.5)

A worker never mounts the project: its session folder is a clone, and its work comes back only through an explicit
collect (DESIGN § Git as a service). Git never rides the worker socket. The hub sends the session a `transfer`
(protocol 1.2, `TransferOrder`): a path on the hub the worker paired with and a bearer token good for that transfer
only, for at most 30 minutes and only while the lease is open. The bytes are a git bundle over the hub's HTTPS:

- **Sync** (`MachineSync.sync`): the hub bundles the branch (git runs where the project's git runs: its sandbox on a
  server) into its repository's own `.git/cuck-transfers/`, never the tree. The worker downloads it
  (`GET /v1/machines/transfers/:id`, resumed with `Range`), checks its size and SHA-256, and makes the folder a
  clone on that branch: `init`, `fetch` from the bundle, `checkout`. Only a folder that holds no repository yet is
  cloned into, and only at the commit the hub named.
- **Collect** (`MachineSync.collect`): the worker bundles `base..branch` (`base` is the synced commit) and uploads
  it in parts of at most 8 MiB (`PUT …?offset=N`; a `409` says where the hub is, so a dropped part resumes). The hub
  checks size and hash, then `CuckGitService.collect` (server/features/git/collect.ts), the single sink, decides:
  never a protected branch; exactly that branch in the bundle; commits on top only (a rewrite is `conflict`); every
  new commit a Conventional Commit; the secret scan over what EACH commit adds; then one compare-and-swap from
  `base` (`stale` when the hub's branch moved). Until then the commits wait under `refs/cuck/collect/<id>`, dropped
  either way, so a refused collect changes nothing.

On the worker the git runs where the session's commands run: as the login user for Direct, in the session's
container for Sandbox (`sandboxGit`), so a repository the sandbox wrote never runs anything on the worker. The
processes that are not sandboxed (the hub, `cuck worker`) only move bytes, and every file they open in a folder a
sandbox can write refuses a symlink: folders are checked as they are made, files open with `O_NOFOLLOW`, and on
Linux the opened file's own path is checked before a byte moves (`packages/tool-host/src/node/transfer-file.ts`).
Only the lease's holder syncs or collects, and both land in the lease's tool audit (`sync.clone`, `sync.collect`).

Proof: `server/features/machines/sync.test.ts` (Direct and Sandbox, the five refusals, tokens, a dropped download
and a failed part resumed, planted symlinks on both ends), `packages/tool-host/conformance/worker-transfer.test.ts`, `packages/tool-host/src/node/transfer-file.test.ts`,
and 11 mutants in verify-machines. Lanes on workers (choosing a worker for a lane, syncing it when the lane starts,
collecting it before its tests and merge) are A3.13; a second sync into a folder that already holds the clone
(fetching what the hub has since) is not built.

## Lanes on workers (A3.13)

A lane's tree (DESIGN § Lanes) can live on a paired worker instead of the hub: "a clone fetched from the hub over the
tunnel, which pushes its branch back" (§ Git as a service). `LanesOnWorkers` (`server/features/machines/
lanes-on-workers.ts`) does it over protocol 1.3's `lane.clone` / `lane.push` → `lane.result`, sent only to a worker
whose report announces them (`frames` in its self-report; `checkPeerFrame`), with the same transfers as sync and
collect (`MachineSync.cloneTo` / `collectFrom`: a one-transfer token, the bundle over the hub's HTTPS, audited as
`lane.clone` / `lane.push`):

- **Open** a lane with `placement: 'worker'`: the hub makes its branch through the git service and keeps no tree.
- **Place** (`place(actor, leaseId, lanes, laneId)`): the lease's worker clones the branch into
  `<session root>/<data folder>/lanes/lane-<id>` (a folder NAME the hub picks, never a path), records which lane and branch
  it holds in that clone's own config (`cuck.lane`, `cuck.laneBranch`), and the lane record moves there
  (`tree: { path: <folder>, machineId, leaseId }`), so the lanes view shows the machine.
- **Push** (`push(...)`): refused unless THIS lease holds the lane; the worker bundles `base..branch` from the lane's
  folder and the hub's `CuckGitService.collect` decides, with a compare-and-swap from the hub's current commit of the
  branch. The worker refuses an order naming a branch its lane folder was not cloned for, so a lane never pushes
  another lane's branch, even through a lease that shares the worker folder.

The worker's handler is `packages/cli/src/worker/lanes.ts`; git runs where the session's commands run (`git -C` into
the lane folder, so a Sandbox session's git runs in its container). Proof: `lanes-on-workers.test.ts` (in process,
and with `CC_REMOTE_WORKER=$RIG_SCRATCH` the real bundle on the disposable VM, `remote-worker.ts`) and the mutants in
`scripts/verify/worker-lanes.ts`.

## Local inputs of a worker's trees (devices D7)

A project may declare gitignored paths its working trees need (large data the repository does not hold). Each worker
says where it keeps them, on that machine only: `{command} tree inputs set <project-id> <folder>` (the folder holding
them at their declared places, the person's original checkout) or `--input <path>` for one path from its own folder;
`list` and `unset` show and clear them. The setting is `<config dir>/worker/tree-inputs.json` (0600, beside the
identity); the hub learns only WHETHER a project has a source there. A new tree links (or copies) each input from it
through the shared linker, and an input the source lacks is reported on the tree, never an error. Details:
[devices and credentials](devices-and-credentials.md).

## Screenshots from a worker (A3.23)

For game tests the agent watches a worker's screen (DESIGN § Previews): `screenshot_page` with `screen: true` sends
protocol 1.3 `screen.capture` through the lease its session holds (`machineScreenPort`, `server/features/machines/
screen-port.ts`; audited as `screen.capture`). The worker answers `screen.capture.result` and the PNG follows as
binary frames under the same `s` and `id` (`FrameScheduler.enqueueBytes`); the hub hands it on only when its size and
SHA-256 match the result (`packages/tool-host/src/wire/worker-calls13.ts`). The model gets it as an image block.

The worker's person decides: `worker run --allow-screen` announces `screen.capture`; without it nothing is announced
and the hub never sends one. The picture is the Node host's (`packages/tool-host/src/node/screen.ts`): `grim` on
Wayland, `xwd` on X11 decoded in-process (`./png.ts`, no image library), `screencapture` on macOS, PowerShell's
CopyFromScreen on Windows; no display is `no_display`, a missing program `unsupported`. Scaled to at most 1600 px.
No lease on the session is a refusal and nothing is captured. The Rust worker announces no 1.3 frame yet.

## Game servers on a worker (A2c.4)

1.3 `port.open`/`port.data`/`port.end` carry a page's /ws into a worker sandbox (`server/features/machines/port.ts`).

## Terminals on a worker (A3.6)

1.3 `tty.open`/`tty.input`/`tty.resize`/`tty.output`/`tty.exit` put a terminal in a lease's place: in a Sandbox
lease the runner's TTY exec in the session's container, in a Direct one a shell on the machine inside the lease's
request (`packages/cli/src/worker/terminals.ts`). Output carries offsets; the worker keeps a log per terminal and the
terminal outlives a dropped connection, so after a reconnect the hub asks from its offset and nothing is lost or
doubled (`packages/tool-host/src/wire/worker-terminals.ts`). The hub hands it to the code module's terminal shape
(`server/features/machines/terminal.ts`). A worker announces the five frames or none; the Rust worker announces none.

## Secrets on a worker (A3.14's worker leg)

A command run through a lease receives the project's secrets the way a sandbox command does, at the moment the hub
hands the call to the worker (`server/features/project-secrets/worker-boundary.ts`): values opened per command, sent
in the call's `env` under carrier names that are not secret-shaped (`CC_SV_<n>`), and the command line names them
only (`env -u CC_SV_0 NAME="$CC_SV_0" /bin/sh -c '<command>'`). Results and streamed output are scrubbed to
`[secret:NAME]` before anything else sees them. A Windows worker is refused a command while secrets are in scope.
Proof: verify-worker-secrets (in process and on the scratch VM; archived with server mode, `archive/server-mode`).

## Signed releases (A3.4)

A release is files + `manifest.json` (each file's SHA-256 and size, the platform, the version) + `manifest.sig`
(Ed25519 over the manifest's exact bytes). `installRelease` checks the signature against PINNED keys first, then the
platform, then that the version is newer (no downgrade, no replay), then each file's bytes and path; it stages into
`releases/<version>/` and switches `current` in one rename, keeping the previous release. A refusal changes nothing.

`<command> worker install <release> --trust <key>` pins the release key on the first install
(`<config>/worker/release-keys.json`, 0600); `<command> worker update <release>` then verifies against the pinned key
only, and a pinned machine refuses a new key offered on the command line (`release-command.test.ts`).

### On the disposable target (A3.4, A3.6, A3.9)

The paired-worker proofs run on the scratch VM `scratch-vm` (never the build host, the CI VM or another VM), from
`scripts/verify/machines-target.ts`, which holds the VM's lock for the whole run and rolls it back to `clean` after.
Its lock is `CC_SCRATCH_LOCK` (on the build host, a lock file in the lead's folder `$RIG_LEAD_DIR`, shared with
every lane); the windows leg needs `CC_WINDOWS_WORKER_SSH` (the Windows PC's ssh destination, `<user>@<address>`). Neither has a
default in the code, which ships without hosts:

- **release** (A3.4): the one-file CLI, two dev keys; `worker install` the first release with `--trust`, the
  INSTALLED copy `worker update`s itself, then a tampered release, one signed by the other key, that key offered on
  the command line and a downgrade are each refused and change nothing; a good later release still installs. Four
  mutants (hashes unchecked, any signature, a new key pinned, a downgrade) each fail it.
- **enforce** (A3.9): `scripts/verify/enforce-target.ts` on the VM: a grower past its scope dies alone, its
  neighbour and the session survive, the uncapped control grows; a scope without `MemoryMax` fails it. Freezing
  (`systemctl --user freeze`) needs the user's full D-Bus, which a minimal server image lacks; the leg says so and
  runs it again with `dbus-user-session`.
- **placement** (A3.6) and **windows** (A3.9's Job Object): below.

**placement** (placement-target, archived with server mode): the worker paired over an SSH reverse tunnel and
driving the VM's own Docker: a Sandbox lease's commands in the runner's container (its image, network none, the
sandbox user, the profile's memory cap within the request), a Direct one on the machine, a Direct command past its
request killed while the session goes on, the kill switch killing what a sandbox left running. Four mutants (the
worker ignores the placement, the hub runs a sandbox directly, the request ignored, the abort kill dropped).

**windows**: the Job Object half runs on the Windows PC as a user-space job (`rq run --class windows`, its owner-present limits):
job-object-target (archived with server mode) builds the Rust host there, pairs `worker run --rust-host`
through a tunnel, and checks hard enforcement in the report, a command past its request failing in its Job Object
while its neighbour and the session go on, and a timed-out command's whole tree dying, a grandchild whose parent
already exited included (without a request that grandchild escapes `taskkill /T`). The job forgets its key and its
folder is deleted when the tunnel closes; the hub revokes the machine (`--leg windows`).

## Not built yet

- The code module choosing a lease for a project's terminal (the bridge is `openWorkerTerminal`; a project placed on
  a worker is not wired yet); terminals on the Rust worker; a Direct terminal is pipes, not a TTY (`resize` is a no-op).
- Re-sync into a folder that already holds the clone; a route and an AI tool to place a lane on a worker (the
  service is built: § Lanes on workers); the lane's session tools (`tool-ports.ts`) reading a worker lane's tree.
- Screenshots, port forwards and terminals on the Rust worker; a `locked` screen is not detected yet. The Rust worker
  syncs, collects and runs lanes on the frames road, and on the hub's HTTPS road through its embedder's transport
  (`HubTransport`, `WorkerSide::with_hub`: the crate itself has no HTTPS client); it announces what it serves
  (`WorkerSide::frames`: the lane and `xfer.*` frames, and the 1.5 tree frames, § below). It places no sandbox
  sessions: a `placement: 'sandbox'` session is refused, never run directly (`src-tauri/tool-host/src/sandbox.rs`).
- A Rust WebSocket transport and device-key handshake. The Rust worker side is built and passes the whole
  conformance suite through the envelope (`conformance/worker-rust.test.ts`, over a pipe that drops like a dead
  link); `cuck worker` (TypeScript) is what holds a real socket today, and `worker run --rust-host` relays it to the
  Rust side. Over the pipe the binary also keeps working trees (`--worker-trees <dir>`), their bytes moved by its
  parent over the hub's HTTPS (`src-tauri/tool-host/src/worker/stdio_transport.rs`, lines `H`/`h`) and its first
  line `I` saying what it serves; `worker run --rust-host` does not pass it yet, so a CLI-relayed Rust worker keeps
  no trees (the AutoHUB agent supplies its own transport).
- Lease start/end in the organisation audit chain (`AuditAction` has no machine actions; `machine_events` holds them).
- `list_machines`'s port in `RuntimePorts` (read as an optional `machines` member until the contract lane adds it;
  the sessions wiring sets it, with `run_on_machine`).
- A machine reached over plain SSH, with no worker on it, is built separately: [SSH machines](ssh-machines.md) (no
  sync, lanes, screenshots or ports there yet).

## Policy on a machine

A machine can carry tags (`lab`, `production`, `kiosk`, your own), be marked idle-only, and report what it is. The rules
for each, the dry run and the proof are in [Fleet](fleet.md#policy-tags-change-rules-idle-only-machines-placement-by-capability).
