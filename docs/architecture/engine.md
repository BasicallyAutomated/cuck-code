# The engine

The engine runs agents: the Code tab's sessions, their subagents and the turns a restarted engine resumes. It runs in
the process of whichever launcher holds the app folder (the desktop app's sidecar, `cuck` or `cuck serve`), one per
app folder ([the app](local-mode.md) § One engine per app folder: the first launcher holds the folder, the others
attach).
`server/features/engine/engine.ts` (`startEngine`) holds the parts that let it outlive what it works on: the turn
journal and resume after a kill, the drain before an update, and keys held in memory (DESIGN.md § … keeps running when AutoHUB doesn’t › 1; ledger A2.2).

Most of this page is about **the engine protects itself** from running out of memory (ledger
A2b.17). Before it, the engine shared one memory group with everything it started, so a dev server, a VM or one
agent too many could fill the group, and the kernel (or systemd-oomd) killed the engine with every agent in it.

## The three rules

1. **The engine runs in a capped memory group of its own**, with no swap, and says so. When it does not, it warns.
2. **New agents wait before the group fills.** The engine counts the agents it runs and starts a new one only while
   its group and the machine have room. Otherwise the agent waits in a visible queue with its reason. Nothing is
   killed or refused.
3. **Anything long-lived an agent starts gets a capped group of its own** (a VM, a dev server, a database: every
   `run_command` with `background: true`, the tool host's `proc.spawn`). It is never charged to the engine's group.

## 1. The engine's group

`server/core/memory-guard/group.ts` reads which cgroup v2 group the process is in (`/proc/self/cgroup`) and the cap
that really holds it: the smallest `memory.max` on the way up to the root. A container's limit, a systemd slice or an
outer scope holds the engine as firmly as its own group does. Swap is read the same way (`memory.swap.max`): a cap
with swap allowed lets the group grow into swap instead of being held, so that is reported too.

| `problem`         | Means                                                                       |
| ----------------- | --------------------------------------------------------------------------- |
| `null`            | Held by a cap with no swap: the good case, logged once at start             |
| `not_capped`      | No cap anywhere above the engine: an out-of-memory kills it with its agents |
| `swap_not_capped` | Capped, but the group may grow into swap                                    |
| `no_cgroup_v2`    | The engine cannot see its group (cgroup v1, macOS, Windows)                 |

The warning text is in `server/core/memory-guard/copy.ts` in English, Spanish and Portuguese.

### Giving the engine its group

Any one of these does it. The engine reads the result; it does not care which was used.

- **The launcher** (`server/core/memory-guard/launch.ts`) runs a command in a transient scope with `MemoryMax` and
  `MemorySwapMax=0`, unless the engine is already held:

  ```sh
  node server/core/memory-guard/launch.ts --memory 4G -- node server/main.ts
  node server/core/memory-guard/launch.ts --memory 2G --require -- cuck serve
  ```

  Without systemd it says what that means and runs uncapped; with `--require` it refuses (exit 3). It stays outside
  the group and forwards SIGTERM and SIGINT, so a drain still reaches the engine.

- **A systemd unit** for a `cuck serve` box:

  ```ini
  [Service]
  ExecStart=/usr/bin/node /opt/app/server/main.ts
  MemoryMax=4G
  MemorySwapMax=0
  ```

- **A container**: the `serve` image (`docker/serve/README.md`) is run with `--memory` and a matching
  `NODE_OPTIONS=--max-old-space-size`; the container's limit is the engine's group.

## 2. Admission: agents wait instead of the engine dying

`server/core/memory-guard/admission.ts` (`createAdmission`) decides whether the next agent may start. The checks run in
order, and the first that fails is the reason shown:

| Check                                                                                                 | Reason (`kind`)    |
| ----------------------------------------------------------------------------------------------------- | ------------------ |
| An optional cap on agents at once (`maxAgents`)                                                       | `agent_limit`      |
| The machine is under memory pressure: PSI `/proc/pressure/memory`, some ≥ 20 % or full ≥ 5 %          | `machine_pressure` |
| The engine's own group is under pressure: its `memory.pressure`, some ≥ 10 % or full ≥ 2 %            | `engine_pressure`  |
| The group's use plus the running agents' expected use plus one more agent stays under 80 % of the cap | `engine_memory`    |
| Uncapped: the machine's MemAvailable keeps 10 % of MemTotal free after one more agent                 | `machine_memory`   |

- **Use** is `memory.current` minus `inactive_file`: page cache the kernel drops first does not count.
- **What one agent costs is learned**: (use − the engine's use with no agent running) ÷ agents running, kept as a
  slowly decaying peak, never below 64 MiB.
- **One agent starts per reading.** The next is decided on a fresh reading (every 500 ms while anything waits), once
  the last one has had time to grow.
- **With nothing running**, an agent starts while the group is under its high-water mark. There is nothing in the
  engine to wait for.
- **A subagent** (`child: true`) starts under the high-water mark without the planned room for one more agent. So a
  parent waiting on its child never waits forever; pressure still holds it.
- **Priority:** higher first, then first come first served. Interactive sessions go above automations, which go above
  background work.
- **A drain** (an engine update) ends the waits: a turn that never started rejects with `EngineDraining` and is sent
  again. It is never left to start after the drain.

`server/features/engine/admitted.ts` (`admittedRuntime`) puts every turn of a runtime through admission: `runTurn`,
and `resumeOpenTurns` as one slot for the resumed pass. `onWait` hears the agent's place and reason whenever either
changes, and `onStart` hears how long it waited. `startEngine({ guard })` wraps its runtime itself and reports
`engine.memory()`: the group, the warning, the running count and the queue.

### Wiring in a host

- **The engine** has one guard per process: `engineGuardOf(services)` in `server/features/engine/guard.ts`. Its
  boot line logs the group, and `sessionAdmission(services)` logs each wait with its reason. The session service
  wraps its two runtimes:

  ```ts
  const guard = await engineGuardOf(services);
  const runtime = admittedRuntime(runtimeFor(services, principal, host, wiring), guard.admission, sessionAdmission(services));
  // the crew's runtime: subagents
  admittedRuntime(runtimeFor(…), guard.admission, { ...sessionAdmission(services), child: true });
  ```

- **The CLI's old in-process runtime** (`legacyLocal`, kept until it is stripped) does the same with
  `createMemoryGuard()` from `server/core/memory-guard`. It prints `holdText(reason)` as the turn's status line.

## 3. Long-lived children get a group of their own

`packages/tool-host/src/node/enforce/long-lived.ts` starts every background process in its own transient scope,
`cuck-job-svc-<id>.scope`, with:

- `MemoryMax` and `MemorySwapMax=0`;
- an `oom_score_adj` of 1000, so the kernel picks it first under machine-wide pressure.

`systemd-run --scope` moves the process out of the caller's group before the program runs, so not one page of it is
charged to the engine. Its output and its tree kill are unchanged: the scope runs inside the host's own process group.

- **The cap** is the host's lease limits when it has them (a worker), else `CUCK_LONG_LIVED_MEMORY` (`16G`), else
  half the machine's memory (the reservation's default, [the fleet](fleet.md)).
- **The routing.** `HostProcesses.longLived` is the runner for these children, and the dispatcher sends `proc.spawn`
  to it (`cmd.run` keeps the ordinary runner). `NodeProcesses` has one unless it is made with `{ longLived: false }`;
  so does `createNodeToolHost({ enforce: { longLived: false } })`.
- **When no scope can be made** (no cgroup v2, no systemd user manager, a container, macOS, the Node host on Windows),
  the child runs where it would have, under `prlimit` where there is one. `placement()` answers `caller_group`, and
  the host's enforcement report says memory `weak` or `none`: the weaker answer, never a silent one.
- **Whether a scope works** is tried once per process with `systemd-run --scope -- true`, at the first background
  process, never when a host is made (a server makes one per request).

A command in a Docker sandbox already runs in a container with its own limits (the runner, [the fleet](fleet.md)
§ enforcement). This rule covers this machine (the bubblewrap sandbox or direct) and workers, where the tool host runs on
the machine's own processes.

## The proof

`server/features/engine/testing/guard-proof.ts` runs on the disposable target only (the scratch VM, `scratch-vm`, 6 GB, no
swap). `bundle-guard-proof.ts` builds it into three files that need nothing but `node`. Each check uses the real
engine, the real runtime with a scripted model, the real tool host and real scopes.

The "16 GB VM" is scaled to that machine: a stand-in that allocates 2.5 GiB, more than the engine's own 1.5 GiB cap. So
it can only boot outside the engine's group.

1. The engine started by its launcher is held by a 1.5 GiB group with no swap, and says so.
2. An agent boots the VM and a dev server: each lands in a group of its own. The VM holds its 2.5 GiB, the dev
   server answers, and the engine's group peaks far under its cap with no OOM kill.
3. Mutant, the child placed in the engine's group: the VM's memory fills the engine's group, and systemd stops the
   whole scope (the engine with it). Check 2 fails.
4. Fourteen agents of 150 MiB pile up in a 1 GiB engine: new ones wait (`engine_memory`), at most four run, all 14
   finish, and the group peaks under its cap.
5. Mutant, admission ignoring pressure: the same pile-up gets the engine killed (exit 137). Check 4 fails.
6. Uncapped negative control: started without its launcher, the engine reports `not_capped` and warns.

The unit tests (`server/core/memory-guard/*.test.ts`, `server/features/engine/admitted.test.ts`,
`packages/tool-host/src/node/enforce/long-lived.test.ts`) prove the same rules on simulated groups and with the
same two mutants.

## The engine in-process

The app runs one engine per app folder, in the app's own process (`server/features/engine/local.ts`, opened by the
sessions module; Q4 archived the engine as its own service for the release). The Code tab's replies run there through
the session service (`server/features/sessions/service.ts` › `startInHub`, a name kept from server mode):

- **Journal.** `engine-journal.db` in the app folder, beside the app's database and its vault: WAL, synchronous FULL,
  written at every step boundary before the step is visible anywhere else. It is its own file, not the app's
  database: the journal writes synchronously, and a second connection to the app's file would wait on a lock the
  same thread holds in an open transaction.
- **Runs.** `engine_runs` in the same file records each reply (its client id, input and model pick) before its turn
  starts, and drops it when the turn ends. A drained turn keeps its run.
- **Resume at start** (`server/features/sessions/local-resume.ts`). Each open run is started again, wired as a new
  turn of its session, under its own reply id: from the journal when it holds the turn (finished steps kept, a call
  cut off reported to the model as not re-run), from its input when the turn never journalled a start, and forgotten
  when the journal says it ended. Then the turns nobody resumed are ended as interrupted (one engine per app folder:
  no other process will finish them). The page re-attaches by its reply id and sees the saved events followed by the
  rest.
- **Drain on SIGTERM.** The sessions module's `preClose` drains: every running turn pauses at its next step boundary
  with a `:drain` checkpoint, and the next launch resumes it. A turn waiting on the person's answer has no boundary to
  reach; the drain waits `DRAIN_WAIT_MS` (5 s) for it, then leaves its run open.
- **Keys.** The turn's model calls go through the billing router, which opens the vault's keys and holds the
  environment's in memory (A4h.3). The call is not held in a database transaction: SQLite has one
  connection, and a call held in one would stop every other request while the model streams.
- **Prompts.** A permission prompt is also filed as an approval (`server/features/sessions/local-approvals.ts`), with
  its in-app notification and realtime events; the first answer, the approval's or the card's, decides it.
- **Commands.** The agent's commands run in a sandbox by default (`server/features/sessions/local-sandbox.ts`:
  bubblewrap, no network, read-only but the project folder and a private `/tmp`). `LOCAL_SANDBOX=off` runs them
  directly; a machine that cannot make the sandbox runs them directly and logs it once.
- **What a turn has.** Pieces that read another module's tables (skills, hooks and the tool library, the web tools,
  outside MCP servers, the server's tool sets, documents, the supervisor, background tests) are wired only while their
  module runs (`server/core/running-modules.ts`); each port line (L.5–L.8) turns its piece on.

The lock on the app folder and the attach file for a second launcher are L.10's. Proof:
`server/features/sessions/verify-local-agent-loop.test.ts` (the real `server/main.ts`: a sandboxed command answered
through an approval and priced on the ledger; SIGKILL mid-turn resumed with nothing run twice; SIGTERM drained and
finished at the next launch; the negative control and two mutants), with `server/features/sessions/sessions-local.test.ts`
and `server/features/engine/local.test.ts`.

### `cuck serve`: the same engine with no window (L.16)

`cuck serve` (`packages/cli/src/commands/serve/`) is the app folder's one engine with no desktop window, a plain
binary with no container. It holds the folder like any launcher (L.10), so a second `cuck serve`, the desktop app,
`cuck` and `cuck mcp` attach to it and never boot another.

- **The page.** `--lan`, `--no-lan`, `--interface <name|ip>`, `--password-stdin`, `--no-password` and `--web-root`
  change the LAN page through the engine's own `PUT /v1/lan` ([the LAN page](lan-page.md)); its on/off choice and
  password hash are kept in the app folder, so a restart serves it again. The web build is `--web-root`, else
  `LAN_WEB_ROOT`, else the `web/` beside a bundle or the repository's `dist/tauri`. `--lan` with no password anywhere
  turns the page on **without one and says so** (never a block; a password is strongly recommended).
  The password is only ever read from stdin.
- **Control changes** (pairing workers, machine ceilings, Accept workers) are the engine's contract routes
  ([machines](machines.md) § The worker gateway). They work from the LAN page with or without a password; the answer
  carries the `no-password` warning, and the command prints it.
- **Subcommands**, for use over SSH, talk to the running engine through the 0600 attach file (loopback, the launch
  token) and never boot one: `status`, `pair` (a code, and the `worker pair --hub --pin` line to run on the machine),
  `machines`, `ceiling <machine> <none|sandbox|direct|full>` (lowering it ends the leases above it),
  `accept-workers on|off`, `password [--none]`. `--json` prints one JSON line. With no engine running they say so
  (exit 1); an engine of another version is refused, as for every attach.

Proof: `packages/cli/test/serve.test.ts` (the page on the chosen interface, no-password and password, each
subcommand against a real worker through the gateway, a second `cuck serve` attaching, and a mutant that drops the
warning).

## The engine as its own service (archived)

Server mode could run the engine as a process of its own that dialled the server (`engine/service`, `engine/hub`,
`engine/channel`, `ENGINE_TOKEN`). Q4 (2026-11-17) chose one in-process engine per app folder instead, and that code is
archived with server mode (L.11, the branch `archive/server-mode`). What it guarded against (the engine outliving what
it deploys) is now the app's own: the journal, resume and drain above, and the detached deploy runner below.

## Deploys from a session

Deploying a target the app knows (a hub such as homelab, D.5), or the app's own deployment (D.7), goes through one path
(ledger P.1, L.9; DESIGN § "keeps running when AutoHUB doesn't" › 2). `server/features/deploys/wiring.ts` builds it over
the protocol (`server/features/deploys/protocol.ts`) and the detached deploy runner; `server/features/deploys/local.ts`
calls it with the app-settings targets (below).

1. The agent's `request_deploy` (packages/agent-runtime/src/tools/deploys) reaches the **deploy desk**
   (`server/features/deploys/desk.ts`). `DeployAccess` (`./access.ts`) refuses before any card exists unless the
   target is one of the app settings' targets and the asker is the app's one person.
2. The desk files a **card** (an approval card) and returns `awaiting_approval`. It deploys nothing. Only a person
   answers it: `request_deploy` is in the approvals' `PERSON_ONLY_TOOLS`, so no trust policy, mode or grant can, and
   the card (`meta.personOnly`) is decided only by a press carrying the person's press key
   (`server/core/auth/person-press.ts`: the app's window, the signed-in LAN page), never the launch token alone (a
   session's own Bash holds it) and never in a batch. The card outlives the turn that asked: it waits until it is
   answered or its approval expires. A card left by an earlier launch, or filed under settings since replaced, is
   cancelled (taken off the Approvals page), and so are the cards still waiting when the app closes.
3. Only when the person accepts the card does the desk hand the deploy to `SelfDeploy.start`, which submits the job to
   the detached runner. The accept works whenever the person gets to it, also after the turn that asked has ended
   (2026-11-30); nothing waits on that turn, and what became of the deploy is kept for the session's next turn.
   A declined card starts nothing.
4. At start, the engine runs `recover()` before any session does. With an open deploy on disk
   (`self-deploy.json` beside the engine's journal), it waits until that job settles. The outcome is posted as a notice
   in the session that asked, and kept for its model (`./notes.ts`: its next step boundary, else its next turn).

**The app's own deployment (D.7).** The settings' `self` block names a runner target, the canonical repo and its
branch. The agent names a commit and nothing else (a plan it supplies is refused): the desk derives the plan from the
code (one derivation, `deploy-runner/src/self-plan.ts`, which the runner's plan-check also runs; `./self-plan-rules.ts`
adapts it): `from` is the running build (the id file the image bakes in, `BUILD_ID_FILE` in `server/core/config.ts`; `CUCK_BUILD_ID` only
without it), resolved as an object, never a ref named like it; the commits; each added migration; and every change to
a schema the code makes at start (`SCHEMA_IN_CODE`), which makes the plan not reversible. An edited applied migration or
a commit off main is refused. The card (`self_deploy`) shows the builds, commits, migrations and whether each can be
undone; the authenticator code typed on it reaches the desk in memory only, never the stored approval. It is refused
until the self-update proof's result clears (`./self-clearance.ts`). The sessions run on through the build; Docker's
SIGTERM drains them at the runner's restart; the new process holds them (`./local-gate.ts`: no turn resumes or starts,
a new one is 409, the orphan sweep ends nothing) until the job settles, then resumes them FIRST and tells the resumed
turn. A job this version cannot follow (no runner wiring, a damaged record, a runner that keeps refusing) is
`needs_person`: held until the person releases them (`POST /v1/deploys/release`, press key only). The LAN page answers
the runner's gate anonymously (`server/core/lan/health-routes.ts`). The settings' `requireCode`, `clearanceFile` and
`buildCaps` are writable with the launch token: the runner's own config and plan check are the authority. Open risk
(PLAN Q2): a Direct-mode agent reads the runner's client secret, so the runner, not this app, must bind a code to a job.

### The deploy desk (L.9)

The app keeps the desk, the protocol and the detached runner; only the server's self-deploy of itself is archived.

- **Targets are app settings.** `GET/PUT /v1/deploys/settings` (plain routes for a loopback request with the launch
  token, like `/v1/lan`) keep `deploys.json` beside the app's database: the runner's URL and client id, the path of
  that client's 0600 secret file (never the secret), and the runner targets this app may ask for. Each is a `target`
  coupling: the sessions keep running while it deploys, and its outcome (live, rolled back, stopped) is posted in the
  session that asked.
- **The asker is the local person** (`localDeployRules`): `CUCK_DEPLOY_ASKERS` is not read; the `self` target is the
  settings' own (above).
- **The card is an approval card.** Only a decision the person made (never a trust policy or a grant) opens the way, and
  the desk claims it with the approval's execute-once token. A declined card and an unknown target start nothing; an
  accept after the asking turn ended starts the deploy, and its notices wait for the session's next turn.
- **Sessions attach.** `deploysOf(services)` is the in-process engine's handle: it attaches a session port (the open run,
  where notices go) and offers `toolset()` to its turns (cc191): `request_deploy` in a session files exactly one
  pending approval card. A notice for a session with no running turn waits for its next turn (`./notes.ts`).

Proof: `server/features/deploys/verify-local-desk.test.ts` runs the real local engine (main.ts's setup on SQLite) against
the real deploy runner over a pretend machine (the unknown target, the declined card, the accepted card with its
outcome; mutant `cardBypassed`). `verify-local-self.test.ts` does the app's own update with a real git repo, the app
restarted by the runner (mutants `agentPlanTrusted`, `policyDecides`, `pressUnbound`, `clearanceIgnored`,
`strandedRuns`, `pauseAtSubmit`, `noRecover`, `reportBeforeResume`); `verify-local-self-turn.test.ts` does it through a
real turn of the app's own sessions (mutants `startUngated`, `heldTurnsAccepted`).
