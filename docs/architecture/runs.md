# Multi-machine runs: roles, order, readiness, addresses, network modes, teardown; test matrices

A run is a set of ROLES — a game server and its clients, say — each with a place to run, a command, a start order and
a readiness check (DESIGN.md § Multi-machine test runs, § Phases 4; ledger A4.1–A4.5). The server starts them in order,
hands each one the addresses it can reach, ends the run, reads the artifacts back and tears everything down. Overview:
[Architecture](README.md). Where the roles count against a machine is [the fleet](fleet.md); a worker role is a
lease on a [machine](machines.md).

## Server: `server/features/runs`

| File                                   | What it holds                                                                                                                                                                                                                                                             |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `spec.ts`                              | What a request must be beyond its shape: unique names, orders 0–9, the timeouts (5 s to an hour; readiness defaults to 60 s or the timeout), a pattern that compiles, a worker role with its folder, at least one `exit` role                                             |
| `orchestrator.ts`, `collect.ts`        | One run: per start group, place, open, hand out addresses, spawn; wait until the group is ready; watch the `exit` roles; then ALWAYS kill, read the artifacts back, close every host, finish the run, release every placement. Its steps are protected (verify's mutants) |
| `addresses.ts`                         | Who reaches whom (pure), by the run's network mode: the ONE place reachability is decided (§ Network modes); an unreachable edge is kept, marked, and says why                                                                                                            |
| `tool-role-host.ts`                    | A role host over any tool host (protocol 1.2): `proc.spawn` / `proc.read` / `proc.kill`, `cmd.run` for a readiness command, `fs.read` for an artifact                                                                                                                     |
| `hub-host.ts`                          | Roles on the server host, in sandboxes of the run's own (one shared, or one per role, by the mode), each folder a copy of the project per role, removed with their folders by the teardown (and the run network with them), so a run never touches the project's sandbox  |
| `worker-host.ts`                       | Roles on a paired worker: one lease per role, as the person who started the run, at the role's level; its folder `<workdir>/.runs/<runId>/<role>`; ending the lease ends the worker session and every process it started                                                  |
| `placement.ts`, `hosts.ts`             | Each role holds its request on its machine through the fleet's placement (a `job`: the ladder never freezes one mid-run); a machine the board does not know counts by its lease. `RoutedRoleHosts` sends a role to the hub or the workers                                 |
| `service.ts`, `record.ts`, `module.ts` | The runs, in memory (a restart forgets them; `close` stops and tears down every live one first), their view, the routes; `openForCode` decides: read to see, work to start and stop                                                                                       |
| `tool-access.ts`                       | The agent's tools' host side: the project's work rule, then every worker role's level on its machine BEFORE anything starts                                                                                                                                               |

Endpoints (`src/api/contract/runs.ts`): `GET/POST /v1/projects/:projectId/runs`, `GET /v1/runs/:runId`,
`POST …/stop`, `GET …/artifacts/:artifactId`; the matrices' five below.

## Network modes (A4.2)

Chosen per run (`StartRunRequest.network`), shown in the topology view's header with what it means, and on every
edge (over what it is reached, or why it is not):

| Mode                               | The server host's sandbox roles                                                       | Between machines                                                                                                                                                                                              |
| ---------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lan` (default, a run before A4.2) | ONE sandbox for the run: they share its loopback (`127.0.0.1:<port>`)                 | Direct roles on two machines reach each other on the LAN                                                                                                                                                      |
| `none`                             | one shared sandbox, loopback only                                                     | nothing                                                                                                                                                                                                       |
| `isolated`                         | one sandbox PER ROLE, network none: no role reaches another, not even on loopback     | nothing; a Direct role is refused (it has its machine's network)                                                                                                                                              |
| `run`                              | one sandbox per role on the run's OWN network, reaching each other as `<role>:<port>` | a Direct role on a worker through a peer relay (`<role>:<port>` on the run network, piped to its LAN address only); Direct to Direct on the LAN; nothing reaches INTO a server-host sandbox (no inbound door) |

The run network is the runner's (`runner/src/run-network/`): `cc-run-<runner>-<runId>`, `--internal` with
`gateway_mode_ipv4=isolated` (the egress recipe: no route out, no gateway on the host), each sandbox joined under its
role's name as its DNS alias; a peer relay is a hardened container named for the remote role, whose only door is a
Unix socket the runner pipes to exactly one private LAN address that is not the runner's own machine. The hub never
names a network: the vocabulary carries `run: { runId, alias }` on `ensureSandbox`, `runPeer` and `runClose` only.
Nothing else is ever attached, so a role never reaches another run, the host, the LAN beyond its relays or the
internet; `runClose` removes the run's sandboxes, relays and network.

## Test matrices (A4.5): `server/features/test-matrices`

One matrix run shoots a page of the project (a file, served at an opaque origin like a published build) in every
TARGET (a browser on an operating system) and viewport, each on a machine that REPORTS what the target needs
(placement by capability through the fleet's `matchCapability`, plus a shooter that has the browser), and diffs
every shot against that cell's LAST GOOD version.

| File                      | What it holds                                                                                                                                                                                                    |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `plan.ts`                 | Cells (target × viewport), where each fits and why none does; the retry rules in words                                                                                                                           |
| `png.ts`, `diff.ts`       | PNG in and out with node:zlib; a pixel moved when a channel moved more than the tolerance, a shot changed above the threshold share (or a size change); the diff image is the shot greyed with what moved in red |
| `baselines.ts`            | The last good version per project, matrix and cell, on disk (`<projects root>/matrices/…`): it survives restarts                                                                                                 |
| `shooter.ts`              | The shooter port; `LocalShooter` is the server host's (Playwright, whichever browsers are installed)                                                                                                             |
| `worker-shooter.ts`       | A paired worker's shooter for one run: a Sandbox lease as the person, the project's branch synced in (`lane.clone`), the shot taken in the sandbox, the picture read back and checked by its SHA-256             |
| `shooter-program.ts`      | The program the hub writes into the worker's sandbox (Node built-ins only): it finds the sandbox's browsers, serves the synced copy on loopback with the shipped headers and takes one browser screenshot        |
| `tools.ts`                | The agent's `matrices` folder: `start_test_matrix`, `get_test_matrix`, `accept_test_matrix_cell`                                                                                                                 |
| `service.ts`, `module.ts` | The runs (in memory), the retry rules, Accept, the five routes (part of the runs API)                                                                                                                            |

**Retry rules** (each run states them with its own numbers): a shot that could not be taken is tried again up to
`retries` times, on the next machine that fits when there is one; a shot over the threshold is taken ONCE more on the
same machine — changed only when both differ from the baseline, `flaky` when the two differ from each other; under
the threshold passes and is never retried. Only a run with nothing changed, failed, flaky or unplaced moves the last
good version; a changed cell keeps its baseline until someone Accepts the new shot.

**Workers.** A request may name up to four paired machines (`workers`: the machine and the project's folder there,
like a run's worker role). Each is a Sandbox lease as the person starting the matrix, so their level on the machine
decides; offline, below Sandbox or without sandboxes it is `unavailable` and says why in every cell only it would have
fitted. The project's CURRENT BRANCH is synced into it (A3.13's protocol 1.3 `lane.clone`, audited as
`matrix.clone`): a worker shoots the branch as committed, and each attempt's note names the browser and the commit.
The server host is tried first for a cell both fit; a retry moves to the next machine that fits. When the run ends the
worker's shots, the program and the synced copy are removed and the lease ends.

**Agent tools** (`tools.ts`, in `serverToolSets`): `start_test_matrix` and `accept_test_matrix_cell` are non-read
tools, so the runtime's gate decides them (the reviewer in `auto`, the person in `ask`); then the project's work rule,
the same as the routes' (Accept needs what the view's Accept needs). `get_test_matrix` is a read of a matrix of the
session's project, with the box the moved pixels are in, and can wait for a running matrix to end.

Endpoints: `GET/POST /v1/projects/:projectId/matrices`, `GET /v1/matrices/:matrixId`,
`GET …/cells/:cellId/images/:kind` (baseline, current or diff, base64 PNG), `POST …/cells/:cellId/accept`. The
topology view lists a project's matrices below its runs: each cell's state, machine, share moved, why, its tries, and
the diff view (baseline / this shot / diff).

**Local mode (L.8).** The same module runs on SQLite (`LOCAL_MODULES`): the "server host" is the person's own
machine and the roles run on the app's paired workers, each a lease at the machine's own ceiling. A local worker is on
the fleet board for its card only, so its roles are counted by their leases. Before anything starts, a run is refused
when a role would take or reach this app's own ports or storage (`own-guard.ts`, the route and the agent's tool both):

- **ports**, on any machine: a role listening on, or a command or readiness command naming, the engine's port or the
  LAN page's (the LAN page answers the whole network);
- **storage**, on this machine (the server host, or a worker whose fingerprint is this machine's): a role whose folder
  holds the app's database, vault or stored files (an ancestor of one, or inside the stored files' folder), or a
  command naming one by its path or file name.

Direct roles keep their machine's network in `lan` mode, so this is a check of the request, not a firewall: a command
that computes the port at run time is not caught (stated in Not built yet).

**Readiness.** `output` (a regular expression on the role's output) works where output streams: a Direct role. A
server-host sandbox returns a command's output only when it ends (the runner buffers it), so a sandbox role is ready by
a `command` that exits 0 (a port probe), or at once. A sandbox command is capped at 15 minutes by the runner's exec.

**Teardown.** Whatever ends the run (every `exit` role done, a failure, Stop, the timeout, the server shutting down):
every process is killed (`proc.kill` of its tree), the artifacts are read (at most 256 KiB each, 30 s in all; a missing
one is listed with why), every host is closed — a lease ended, a role's folder removed — and the run's sandbox is
REMOVED, so nothing it started outlives it.

**A machine lost mid-run** (A4.6). A worker link holds a call while its machine is offline (it resumes on a
reconnect), so a role's calls race the machine's connection (`unlessLost`, `worker-host.ts`): offline for
`LOST_AFTER_MS` (10 s), the call fails with `RoleLost`, the orchestrator fails THAT role ("… lost its connection to the
server") and the run tears down the rest; the lost role's lease is ended, and the worker stops the role when it is back.

## The tools: `packages/agent-runtime/src/tools/runs`

`start_test_run` is a non-read (`execute`): the runtime's gate decides it — the reviewer in `auto` (an escalation is
the person's prompt), the person in `ask`. `get_test_run` reads a run of the same session. The host side
(`createRunsToolSet(runsToolAccess(services, principal))` in a session's `extraToolSets`) refuses a run whose worker
role has no lease — the person's level on that machine below the role's — before anything starts.

<!-- feature: code -->

## The topology view: `src/features/code/views/topology`

The Code tab's Runs tab (bottom panel; a sheet above the agent on a phone), its own chunk. One run at a time: its
roles in their start groups, each with its placement, state, address, the addresses it was handed and the ones it
cannot reach yet, and its output; then the artifacts and the events. While a run is going the list is read every
2 s. Its copy is `code.runs.*`.

<!-- /feature -->

## Proof

Local mode: `server/features/runs/verify-local-runs.test.ts` runs `server/main.ts` on SQLite: two
paired workers each run a step of one `lan` run (artifacts read back, leases ended); this app's port taken or named,
its folder and its database or vault named are refused before anything starts; a sandboxed command's refused request
reaches the project's egress log over the runner link; with runs, ssh-targets and sandbox-egress left out of
`LOCAL_MODULES` none of it works, and the mutant that skips the check (`testing/lan-block-skipped.ts`) is caught. The
check itself: `server/features/runs/own-guard.test.ts`.

`scripts/verify/runs.ts` (verify-runs; the checks are in `server/features/runs/verify/`) runs a real stack — the server, a runner on this machine's engine and a worker
paired on the disposable VM over a reverse SSH tunnel — with a mutant per claim, plus the unit suites
(`tests/unit/runs`, `runner/src/run-network`). Its network checks (`network-checks.ts`): an isolated client reaches
the server neither on loopback nor by name (mutants `isolated-shared`, `wide-addresses`); on a run network a sandbox
client reaches the sandbox server by name and the VM's Direct server through its relay and nothing else — the VM
directly, this machine, the internet — while the VM's Direct client is told there is no inbound door (`no-relay`); two
runs at once never reach each other while each reaches its own (`one-network`).

<!-- feature: code -->

The view: `tests/unit/features/code/topology.test.tsx` and, with `--e2e`, `tests/e2e/shell/code.runs.spec.ts` at desktop
and phone width.

<!-- /feature -->

<!-- feature: code -->

`scripts/verify/multiplayer-3m.ts` (A4.6; `server/features/runs/verify/multiplayer-3m.ts`) runs a real game across
three machines: the server Direct on the VM, one client in this host's sandbox on the run network (through the relay),
one Direct on a Windows PC (a Windows worker through the dispatcher's `run --class windows`); both clients must receive
the other's moves through the server. The live topology view is recorded during the run (the list it polls, sampled, and headless
screenshots of the view itself: `multiplayer-3m-live.ts`); after it, 0 containers and 0 processes of the run on all
three. Its negative control cuts the PC's connection mid-run: that role fails, the run still tears down.

<!-- /feature -->

`scripts/verify/test-matrices.ts` (verify-test-matrices; `server/features/test-matrices/verify.ts`) runs a matrix
over two real browsers and two viewports: a first run is new, an unchanged build passes, a planted change is flagged
in every cell with its diff red where it moved, the old build passes again, a Windows target is unplaced with why, a
failed shot is retried and an unstable picture is flaky; mutants `no-threshold` and `no-reshoot`. Its `--leg workers`
(`worker-matrix.test.ts`, on the disposable target under its lock, rolled back after) runs a matrix across the server
host and a paired worker whose sandbox is the pinned Playwright image: Chromium is shot on the server host, Firefox in
the worker's sandbox from the synced branch (its SHA-256 checked, the lease audited, nothing left behind), a committed
change is flagged in both against each cell's own last good version, and a live session with a scripted model starts
a matrix, reads it and accepts the worker's cell through the gate; mutants: the worker's target falling back to the
server host, and the matrix tools dropped from the session.

## Not built yet

- In local mode the own-ports-and-storage check reads the request: a role on this machine that builds the port or the
  path at run time is not stopped (Direct roles have no firewall of their own); the LAN page's port is known only
  when it is set (`LAN_PORT=0` picks one at switch-on, which the check does not see).

- An inbound door into the server host's sandboxes (a worker's Direct role reaching a server-host sandbox role) and
  sandbox roles ON a worker joining the run network: both edges are said as unreachable.
- A worker shooter on a machine without sandboxes (a Windows PC's Direct worker): matrices shoot in a worker's
  sandbox only. A worker shoots the branch as committed, never uncommitted edits. WebKit has no command-line
  screenshot, so a worker offers Chromium and Firefox.
- Lines drawn between roles: the view lists each role's edges on its card (a drawn graph needs a component in the UI
  kit).
- Runs survive a server restart: they are in memory and end with the server.
- Syncing the project to a worker role's folder (A3.13's sync): a worker role runs in its own folder as it is.
