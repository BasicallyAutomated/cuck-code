# Machines: workers, rules, leases

A **machine** is a computer paired with this app so agent sessions can run tools on it (ledger A3). It holds ONE
outbound WebSocket to the app's worker gateway and serves any number of tool-host sessions over it: no inbound port on
the machine, no VPN, no SSH. The app is local only: one person, one engine, no accounts or organisations ("the hub" in
the wire sections below is the app's engine side of that socket). Another copy of the app on the LAN is also a machine
([the LAN swarm](lan-swarm.md)), and with AutoHUB plugged in its fleet agents are too (below). A machine with nothing of
ours on it can be added over SSH ([SSH machines](ssh-machines.md)): the same list, ceiling, leases and audit. Files and
SSH between machines: [the swarm](swarm-ssh.md). The transport was measured in A0.4.

| Piece           | Where                                        | What it does                                                                                                                    |
| --------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Worker wire     | `packages/tool-host/src/wire/worker*.ts`     | the `{ s, ...v1 }` envelope over one socket; binary chunks of at most 64 KiB; turns between sessions; ack, resume, the journal  |
| Rust worker     | `src-tauri/tool-host/src/worker/`            | the same worker side in Rust (journal, turns, held results, resume); `tool-host --worker-stdio` serves it over a pipe           |
| Handshake       | `packages/tool-host/src/wire/worker-auth.ts` | the challenge, `auth.pair` / `auth.connect`, the signed payload, Ed25519 checks                                                 |
| `cuck worker`   | `packages/cli/src/worker/`                   | the device key, the disk journal, the reconnect loop, the root allowlist, signed self-update                                    |
| Machines module | `server/features/machines/`                  | pairing codes, machines, ceilings, leases, the tool audit, the kill switch, revoke (the A3 rule resolver is kept, unreachable)  |
| Worker endpoint | `server/features/realtime/worker.ts`         | `GET /v1/machines/connect`, the 10 s handshake, pings every 15 s                                                                |
| Panel API       | `server/features/machines/panel.ts`          | `/v1/machines` (`src/api/contract/machines.ts`): the machines, their leases, the person's controls                              |
| Machines panel  | `src/features/fleet/machines/`               | the fleet page's section: pair a machine, the opt-in, its ceiling, leases, the kill switch, revoke <!-- feature: fleet -->      |
| `list_machines` | `packages/agent-runtime/src/tools/machines/` | the agent's read of the machines it may use                                                                                     |
| Machine memory  | `server/features/memory/session.ts`          | each machine's notes and profile beside `list_machines` / `run_on_machine` answers; notes learned from failed calls (DESIGN.md) |
| SSH machines    | `server/features/machines/ssh/`              | machines over plain SSH: the pinned host key, SFTP files, exec-channel commands under `createToolHost` (ssh-machines.md)        |
| Placement       | `packages/cli/src/worker/sandbox.ts`         | a sandbox session's host: files on the worker, commands, tests and git in the runner's container for the folder                 |
| Worker runner   | `runner/src/worker-mode/`                    | the Runner driven in process by `cuck worker --sandbox-config`; a session's folder mapped back to the runner's layout           |
| Sync, worker    | `packages/cli/src/worker/sync.ts`            | a session's folder cloned from a bundle, its new commits bundled and uploaded (the collect)                                     |
| Sync, hub       | `server/features/machines/sync.ts`           | the transfers (`/v1/machines/transfers/:id`), one token each; the collect goes to `CuckGitService.collect`                      |
| Releases        | `packaging/worker/`                          | `sign.ts`: a release's manifest and signature (dev key; the real key is AR.7)                                                   |

## The wire

`WorkerLink` (hub, one per machine) and `WorkerSide` (worker) speak protocol 1.2's worker messages
(`packages/tool-host/src/protocol/worker.ts`). Each session is an ordinary v1 host behind a virtual channel, so the
conformance suite runs unchanged through the envelope (`conformance/worker-wire.test.ts`, with a second session on
the same socket the whole time).

- **No frame over 64 KiB.** Bigger frames are cut into binary frames (`4-byte header length + JSON header + bytes`)
  and put back together on the other side. The sender takes one frame per session per turn, so a session moving a
  megabyte delays another's call by one chunk. `conformance/worker-transport.test.ts` measures it at 10 MB/s against
  a negative control that sends the same write as one frame.
- **Journal before run.** The worker records each call (fsync'd) before it runs, holds each result until the hub's
  `ack`, and starts every connection with `resume`. A call the journal lists as `running`/`done` is waited for; one
  it never recorded never arrived and is sent again; after a worker PROCESS restart everything it held is `lost`
  and the hub answers `internal: host restarted`. Nothing ever runs twice.
- **Offline.** The hub queues frames (bounded, 1000) and sends them in order on reattach. Reconnect backoff is 200 ms
  doubling to 5 s with jitter, forever, except after a refusal no retry can fix (revoked, unknown, bad signature).
- **Keepalive.** The hub pings every 15 s and terminates after 2 missed pongs; the worker terminates when no ping
  came for three intervals.

The Rust host has the same worker side (`src-tauri/tool-host/src/worker/`: `journal`, `sched`, `side`, `channel`,
`stdio`). `tool-host --worker-stdio --worker-root <dir>` serves it on a pipe, one host per `session.open` inside the
allowed folders; the TypeScript `WorkerLink` drives it in `conformance/worker-rust.test.ts` (`pnpm
conformance:rust`), where a drop is a dead link: the worker writes into it until the next socket opens, so a result
comes back only because it was held.

## Pairing and the device key

The person makes a pairing code (Settings › Workers) (8 characters, 40 bits, shown once, stored as SHA-256, 10 minutes, one use,
at most 5 waiting). `cuck worker pair <code> --hub <url>` makes an Ed25519 key pair, signs the hub's nonce with it and
sends the code and the public key. The code is consumed by one conditional UPDATE, so two racing workers cannot both
pair. Every later connection signs a fresh 32-byte nonce under `tool-host-worker-auth-v1\n<kind>\n<nonce>\n<subject>`:
a signature made for one purpose, nonce or machine proves nothing for another. The hub holds public keys only.
**Revoke** ends every lease, deletes the public key, closes the socket; the row stays for its history.

The private key is in `<config>/worker/identity.json`, mode 0600 in a 0700 folder, refused at load when others may
read it. The OS keychain is the planned home (not built).

## The ceiling and the three levels

`none < sandbox (containers) < direct (tools as the login user, in a synced folder) < full (a shell)`.

In the local app one person owns every machine, and each machine's own **ceiling** decides how far the app may use it
(`PATCH /v1/machines/:machineId` with `{ "ceiling": "direct" }`; `localLevel` in `server/features/machines/rules.ts`):

1. Off (the machine is not opted in), revoked or tagged `kiosk`: nothing, the person included.
2. Otherwise the ceiling: sandbox by default (sandboxed commands stay on unless the person chooses Direct), then
   direct, full or none.
3. There are no rules: who holds a machine is its assignment ([machine assignments](machine-assignments.md)), an admin every one.
4. Lowering the ceiling, turning the machine off or revoking it ends at once every lease above what is now allowed.

A machine belongs to the app, is on as soon as it pairs, and shows as a card on the fleet board. The module's tables
run on SQLite from the same migrations. The A3 resolver for rules, organisations and a server admin is still in
`rules.ts`, with its mutation-tested unit suite (`tests/unit/machines/rules.test.ts`), but nothing in the local app
reaches it. Proof: `server/features/machines/verify-local-machines.test.ts` (the real local engine and a real worker; a
mutant that ignores the ceiling is caught).

## The worker gateway (local mode, L.18)

The engine listens on loopback only. Workers on other machines dial the **worker gateway**
(`server/features/machines/gateway.ts`): a TLS listener in the engine's process on ONE private address, the LAN page's
interface (the person's pick, or the machine's one physical card, never a Docker, WSL or VM bridge;
`WORKER_GATEWAY_BIND`, else `LAN_BIND`, overrides it), port `WORKER_GATEWAY_PORT` (47802). It re-reads the address
every 5 s and rebinds when it changes.

- **Device routes only.** `GET /v1/machines/connect` (the socket; the worker's own Ed25519 device key decides, at the
  challenge) and `GET|PUT /v1/machines/transfers/:id` (each transfer's bearer token decides) pass with no LAN cookie
  and no launch token. Everything else answers `403 local-only`, the launch token or not.
- **Control routes answer this machine or the LAN page.** Pairing codes, a machine's ceiling, the opt-in, rules,
  leases, revoke and the gateway's own switch answer loopback with the launch token, which is also what the LAN page
  forwards after its password cookie. With no LAN password they still work (2026-11-17, a password strongly
  recommended): every control answer then carries `x-cuck-warning: no-password`, and the pairing code and the
  gateway's status carry `warnings: ['no-password']` in their body.
- **Accept workers** (`GET/PATCH /v1/worker-gateway`, Settings › Workers; on by default, since pairing still needs a
  one-time code from this machine or the LAN page). Off: the live workers are dropped, every worker (a paired one, a
  new pairing, on loopback too) is refused `not_accepting` at connect, and the gateway stops listening. The worker
  keeps retrying; on again, it is back.
- **The pinned certificate.** One self-signed ECDSA P-256 certificate per app folder (`./certificate.ts`, DER made
  by hand: Node makes keys, not certificates), kept in `worker-gateway.json` beside the database with its key sealed
  under the app secret's `worker-gateway` key (`./gateway-state.ts`). Settings › Workers shows its fingerprint and the
  command: `<command> worker pair <code> --hub https://<address>:47802 --pin <fingerprint>`. The worker stores the
  pin with its device key and refuses any other certificate (`packages/cli/src/worker/pin.ts`): the socket on the
  upgrade, before the challenge is answered; a transfer after the handshake, before the request is written. A new
  app secret makes a new certificate, which paired workers refuse until paired again.

Proof: `server/features/machines/verify-worker-gateway.test.ts` (a real local server on SQLite behind a fake Docker
bridge and WSL switch, the real worker code over this machine's private IPv4: pairing and a lease through the gateway
with only the device key and the pin; control refused over it; the LAN page with no password and with one; a server
presenting another certificate refused, with its negative control; Accept workers off and on). Its mutants
(`verify-worker-gateway-mutants.sh`): the LAN cookie demanded of workers, the pin unchecked, Accept workers ignored.
Unit: `certificate.test.ts`, `packages/cli/src/worker/pin.test.ts`, `tests/unit/code/local-workers.test.tsx`.

## AutoHUB agents as machines (local mode, L.20)

With the app linked to AutoHUB ([the app link](app-link.md)), the fleet agents the hub offers ARE this app's
machines (`server/features/machines/hub-agents.ts`): the hub's `hubMachines` frame is the list, with no second
pairing and no second list. The rows live in `machines` like any other (an agent's own is `hub-<hash of its id>`),
with the hub's offer in `machine_hub_agents` (`./migrations/0005`), so the list survives a relaunch, offline until the
hub speaks again.

- **One entry.** An agent whose fingerprint is a machine paired here (this app's own machine, also an agent) is
  merged into that entry, uncapped by the offer (its own ceiling decides), leased without the hub while its own
  worker is connected. Any other agent is capped by the hub (`hub_limit`) and its ceiling here (`./hub-levels.ts`:
  Sandbox, or the hub's level when it places none; a person's level kept).
- **The hub decides at every lease** (P.24; v1 platform admins hold everything on any machine, impersonation
  refused): a lease on an agent sends `lease.open` and waits for the hub's `lease`; a refusal refuses it and nothing
  opens. The level granted may be lower than asked, never higher. A lease the hub closes ends here at once.
- **The road** is the hub's pick: `relay` carries the lease's worker-wire frames through the hub as `toolHost` frames
  (`./hub-relay.ts`: a `WorkerSocket`, so the session runs on an ordinary `WorkerLink`; at most 64 KiB each, numbered
  per lease and direction); `lan-tool-host` has the agent's tool-host dial this app's worker gateway with the pairing
  code the hub sent, which the app keeps as vouched for that agent (`vouchPairingCode`: the key joins the agent's own
  entry, and only a worker reporting the agent's fingerprint may use it). `ssh` (the agents' own tunnel) is not a tool
  session: one command per `lease.ssh`, or an interactive terminal (`lease.term.*`, below).
- **Sync, collect and lanes over the relay** (cc232) ride the lease's own frames: tool-host 1.3 _transfer in frames_
  (`packages/tool-host/src/protocol/worker-xfer.ts`): the order says `road: 'frames'` (no path, no token), and the
  bundle follows as `xfer.chunk` frames of at most 32 KiB decoded (each frame under 64 KiB), numbered per transfer,
  acknowledged (`xfer.ack`, a window of 16), closed by `xfer.end` with the count, size and SHA-256. A frame over
  64 KiB, a chunk over 32 KiB or past the order's size, a chunk past the next one and an end that does not match each
  fail the transfer (`xfer.fail`), never the session; a resent chunk is ignored, so after a dropped socket both
  sides say how far they got and the sender goes on from there. Both hosts serve it (the Node `WorkerSide` road, the
  Rust `WorkerSide::with_transfers`, `--worker-data-folder`), the same audit and size caps as the HTTPS road. The LAN
  road keeps the HTTPS fetch.
- **Interactive terminals** (cc232) over the agent's SSH: `lease.term.open` at a size in a Full lease of its own (the
  hub agreed `leaseTerminals`), keystrokes and output as numbered base64 frames of at most 16 KiB, `lease.term.resize`,
  and `lease.term.exit` with the shell's status as the last frame; the lease ends with the terminal, and a lease the
  hub closes ends its terminals (`HubAgents.terminal`, `openAgentTerminal` in `./commands.ts`, audited
  `ssh.terminal`). The panel opens one (`POST /v1/machines/:machineId/terminals`, `TerminalBox`); it streams like a
  Code terminal through the code module's live work, keyed `machine.<machineId>`.
- **An agent without the tool-host worker** (before agent 0.1.70) takes a tool lease and closes its session before
  the tool host's hello. `MachinesService` says so (`NoToolHostRefusal`, for every caller: commands, runs, previews,
  imports) and `HubAgents.markNoToolHost` remembers it until the agent comes back online. `list_machines` then
  reports its `modes` as `['shell']` with `noToolsBecause`, and `run_on_machine` runs a command there as a shell:
  decided before the gate when known (the approval card says "as a shell" and why), else put through the gate again
  as a shell (`gateAgain`) when the tool call is what finds out. The shell keeps its own rule (Full on the machine).
  Proof: `server/features/machines/verify-run-on-machine-shell.test.ts`.
- **Tested from any session, Claude Code's too** (2026-11-22): an agent offered here (AutoHUB's plugin page ›
  Connect › Machines; tool calls need agent 0.1.70+) is a machine like any; a session holding a lease on it sees its
  screen with `screenshot_page` `screen: true`, a Claude Code run included ([outside engines](../backend/outside-engines.md)).
  The capture is an action decided by the session's mode (asked in Ask and Auto-edit, as a command on the machine is):
  the lease says where the picture comes from, not that the person agreed to send it to the model.
- **Where AutoHUB keeps it.** Each agent's `businessId` is kept on its row (`./migrations/0006`): it survives a
  relaunch with the hub silent, and the next offer refreshes it.
- **Notes (P.23).** An agent machine's notes are the hub's device notes, sent with the offer; the fleet board,
  `get_fleet_resources` and placement read those (`FleetNotes.setExternal`), and they are changed at the hub only. A
  standalone machine keeps its own A3.25 notes.
- **Unlinking** retires every agent: their leases end and their rows leave the list (kept, revoked, for their
  history). The link dropping ends the relayed leases and shows the agents offline. Revoke is refused on an agent:
  AutoHUB provides it.

Proof: `server/features/machines/verify-local-hub-machines.test.ts` (the real local engine on SQLite against the
stand-in hub with the real worker code as its agents: one entry each, the merge, Sandbox by default and Direct when
set over relayed frames, a non-admin and an impersonating admin refused, the LAN road, a lease the hub closes, the
notes, unlink; negative control: unlinked, no agent machines; mutants: a duplicate entry, a lease without the hub's
yes). `server/features/machines/verify-relayed-transfers.test.ts` (cc232: a relayed lease syncs a folder, collects a
commit and places and pushes a lane, byte-identical, every byte in relayed frames; an interactive terminal opens,
echoes, resizes and exits with its status; `businessId` survives a relaunch; negative controls: an agent without the
handlers refuses by name, a hub without `leaseTerminals` opens none). Parity: `packages/tool-host/conformance/
worker-xfer.test.ts` on both hosts (clone, collect, lanes, a resume after a drop, every refusal; mutants
`conformance/xfer-mutants.sh`: a frame over 64 KiB accepted, an out-of-order frame accepted, on each host). Unit:
`./hub-relay.test.ts`, `packages/sdk/src/hub/app-link/leases-terminal.test.ts`.
Unit, the fleet page's side: `tests/unit/features/fleet/machines-hub.test.tsx`. <!-- feature: fleet -->

## Hub-linked workers (2026-11-21)

Built-in workers in AutoHUB agents, paired through the linked hub (`hubWorkers`), off-LAN ones reaching the gateway's
routes through the hub (`hubWorkerTunnel`, the tunnel door), each hub's stop of its own workers and the server-kept input sources: [Devices › Hub-linked workers](devices-and-credentials.md#hub-linked-workers-built-in-workers-in-autohub-agents-2026-11-21).
Every worker frame the hub acts on is checked first (`packages/tool-host/src/protocol/validate-worker-up.ts`), and an
action on a second machine after another machine's output asks the automatic reviewer
(`packages/agent-runtime/src/gate/cross-machine.ts`).

## Leases, the audit and the kill switch

A lease (`machine_leases`) is one person using one machine at one level, and on a worker it is one worker session.
Every call on a lease is written to `machine_tool_audit` BEFORE it is sent: the tool and its target (the first path
it names, or a command's program name), never its contents. A call that cannot be audited is not sent. The **kill
switch** ends every open lease on a machine (or every lease the person may end): each lease's session closes, the
worker disposes its host, and every process it started stops. `machine_events` records pairing, opt-in, rules,
leases, kill switches and revokes.

The worker refuses on its own anything outside its `--root` folders (symlinks resolved) and `bypass` unless it was
started with `--allow-bypass`, whatever the ceiling says.

**verify-machines** (`node scripts/verify/machines.ts`, through `heavy`) runs the rules unit suite, the end-to-end
suites (a real engine on SQLite, real `cuck worker` code) and the worker's node suites, then 30 source mutants (a DENY
ignored, the hub cap removed, a lease past its level, calls sent unaudited, a kill switch that leaves the session open,
a pairing code used twice, any signature accepted, revoke leaving the socket open, the four placement ones, the panel's
six, and sync and collect's eleven); each must fail a suite.

## The panel and its API (A3.7)

`GET /v1/machines` answers the machines the caller holds (an admin every one; [machine assignments](machine-assignments.md)). The controls are routes
over the same service: a pairing code (`POST /v1/machines/pairing-codes`, never replayed under an `Idempotency-Key`,
10 a minute), the opt-in and the ceiling (`PATCH`), ending a lease, the kill switch (`POST …/kill`) and revoke
(`DELETE`); the rule routes always refuse (the ceiling decides). The control routes answer this machine, or the LAN
page after its password (§ The worker gateway).
Each machine is a row of the fleet page's ONE Machines list, its paired part in its details (`src/features/fleet/machines/`, catalog `src/copy/en/machines.ts`): each connection's ceiling is its one control, first in its details with every other connection of the same machine (`MachineAccess.tsx`), and an AutoHUB agent carries a "From AutoHUB" badge and its notes from AutoHUB. <!-- feature: fleet -->
Proof: `tests/unit/features/fleet/machines-list.test.tsx`. <!-- feature: fleet -->
Over HTTP, with real workers: `server/features/machines/verify-local-machines.test.ts`.

## Placement: sandbox and direct (A3.6)

A lease at `sandbox` opens its worker session with `placement: 'sandbox'` (protocol 1.2, `SessionOpenMessage`); a
lease at `direct` or `full` with `direct`. The hub asks for a sandbox only on a machine whose report says
`sandboxes` (a worker started with `--sandbox-config <runner.json>`); otherwise the lease is refused (`unsupported`),
never run directly in its place. The app's own machine is placed in a sandbox the same way when its ceiling is sandbox.

On the worker, a sandbox session's tool host keeps the files on the worker (confined as ever) and sends every
command, test and git call to the container the worker's runner makes for the folder: the same template, network
none, the folder as `/work`, the sandbox user (`runner/src/worker-mode/`). The folder must be a project folder in the
runner's layout (`<projectRoot>/server/<id>`, `org/<owner>/<id>`, `person/<owner>/<id>`) or the session is refused;
the sandbox is made when the session opens. Ending the session (the lease, the kill switch) aborts running commands,
which kills their process tree inside the sandbox. No terminals in a worker sandbox yet. Proof: `placement.test.ts`,
`packages/cli/src/worker/sandbox.test.ts`, `runner/src/worker-mode/worker-mode.test.ts` (over `HostExecEngine`, which
runs the runner's execs as host processes), and with a real engine on the disposable target: `placement-target.test.ts` (§ On the disposable target).

A lease at `sandbox` or `direct` also sends its request as the session's `limits` (A3.9); `full` sends none. The
sandbox gets the runner's largest profile within it, or the session is refused; direct commands run inside it (see
`docs/architecture/fleet.md` § Enforcement).

A worker's self-report carries its enforcement report (how firmly it holds a Direct lease to its request): the
Node host's probe, or the Rust host's `hello` (below).

### The Rust host on a worker (`--rust-host`, A3.9)

`<command> worker run --root <folder> --rust-host <tool-host>` serves the sessions with the Rust host's worker side
instead of the in-process Node host (`packages/cli/src/worker/rust-host.ts`): on Windows every command of a lease
with a request then runs in its own Job Object (memory and CPU for the whole job, killed as one tree). The CLI keeps
the socket and the device key and relays the frames over the binary's stdio worker wire (`A`, `X`, `T<json>`,
`B<base64>`; src-tauri/tool-host/src/worker/stdio.rs); the report takes the tools and the enforcement from the Rust
host's `hello` (hard on Windows, none elsewhere, GPU admission when `nvidia-smi` is on the PATH, the same in
`sys.stats`). It places no sandboxes (`--sandbox-config` with it is refused) and announces no 1.3 frame.

## Working trees (devices D1–D6)

A project's canonical repository (its folder under `PROJECTS_ROOT`) keeps the main branch; every other tree of it is a
**working tree** in one registry, `code_worktrees` (`server/features/machines/trees/`; recipe
[working-trees](../recipes/working-trees.md)). The hub is a device too (`hub` in the per-device routes). Routes:
`trees/routes.ts`; from a terminal, `cuck tree list|get|sync|push|wipe` (`packages/cli/src/worktrees/command.ts`).

- **Hub trees** live OFF the project folder: `<WORKTREES_ROOT>/<projectId>/<branch, / as _>`, each a `git worktree add`
  (`server/features/lanes/workspace.ts` › `hubTreesDirOf`). Lanes, task branches, best-of-N attempts, crews and test
  snapshots all make theirs through `CuckGitService`, whose hook (`trees/hub.ts` › `hubTreeHook`) records each one;
  listing a project's trees catches up with `git worktree list` (an unknown tree adopted, a vanished one `missing`).
  Trees made before D2 under `<project>/<data folder>/worktrees` are `hub_legacy`: listed and wipeable, never made.
  The hook's writes are queued, never awaited by git: a tree is made inside request transactions, where a query on
  the app's handle would wait for SQLite's one connection.
- **Lane records** are in `cuck_lanes`, read once at start and written behind (`lanes/store-db.ts`), so the hourly
  cleanup reaches every project's ended lanes after a restart.
- **Device trees** (protocol 1.5, `packages/tool-host/src/protocol/worker-trees.ts`; the worker's side
  `packages/cli/src/worker/trees.ts`, its trees folder `--trees`, default `<first root>/<data folder>/trees`): `create`
  clones a bundle of the branch (made in the canonical repository first when new), `sync` fetches an incremental bundle
  from the tree's `cuck.syncedCommit`, `push` uploads `base..branch` for `CuckGitService.collect`. Bundles go over the
  hub's HTTPS as device transfers (`MachineSync.openDeviceTransfer`: valid while the device is connected), never the
  socket and never a local-path clone of the share. Each device sends `tree.inventory` after every `resume` and after
  each change (`WorkerSide.treesChanged`); `trees/devices.ts` › `reconcileDevice` refreshes, adopts (a pre-1.5 lane
  clone too) and marks `missing` what a complete report lacks.
- **Wipes** (`trees/wipe.ts`): one tree, a device's, or a project's; never the canonical repository (refused by path,
  whatever a row says). A tree holding work answers `needs_choice` until `save` (`wip/<device>/<branch>`, or the next
  free `wip/<device>-<n>/<branch>`, through the collect rules) or `discard`. A device save pushes first and trusts the
  push's report, never the registry's stale counts. An offline device's wipe waits in `device_operations` and runs
  after its next inventory; one sent to a connected device is a `running` row while it runs (a hub stopped mid-wipe
  runs it again); one cut off by a dropped connection (`TREE_DISCONNECTED`) goes back there. The device deletes only a
  folder whose own git config's `cuck.tree` is the tree's id, inside its trees folder; without `discard` it refuses a
  dirty tree, and it refuses one whose head is not the `expectHead` an order names. Every create, sync, push and wipe
  is written to the device's `machine_events`.
- **Proof:** `server/features/machines/verify-device-trees.test.ts`, its mutants `verify-device-trees-mutants.sh`, and
  the shim's `tests/node/serve-git-shim.test.ts` (the serve image's git trusts the projects root AND the worktrees root:
  a tree's git directory lives in the share).

What a leased worker does once it is placed (sync and collect, lanes, screenshots, game servers, terminals, secrets) and how
its releases are signed: [work on a worker](machines-on-a-worker.md).
