# The fleet: reservations, scheduling, enforcement and the board

How the app decides where work runs and keeps it from taking a machine down (DESIGN.md § Resource reservations and the
live fleet board; ledger A1.10, A3.8–A3.12, A3.25–A3.28). Overview: [Architecture](README.md).

## Server: `server/features/fleet`

| File                                                             | What it holds                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `admission.ts`, `admission-types.ts`                             | One machine's reservation check, pressure check and queue: ONE serialized pump that reads pressure, then re-checks and commits with no `await` in between. `tryPlace` is the same commit for the scheduler. `setHeld` is the ladder's hold; `setReservation(r, ceiling)` keeps a job that fits a later window waiting instead of refusing it                       |
| `scheduler.ts`                                                   | The multi-machine scheduler: a job that names no machine goes to the opted-in machine with the most reserved memory left that passes both checks at commit; otherwise it waits in ONE queue with the closest machine's reason and moves to whichever frees first. GPU jobs only on machines that report a GPU. A job no machine could ever take is refused at once |
| `schedule.ts`                                                    | Reservations that vary by time of day: ordered windows in one IANA zone, first covering window wins, a window may cross midnight; the ceiling is each dimension's maximum                                                                                                                                                                                          |
| `ladder.ts`                                                      | The pressure ladder: under outside pressure, stop admissions (hold), then freeze the newest low-priority job, then stop it; the first calm reading lets admissions go, frozen jobs thaw after a calm period. Interactive jobs are never taken                                                                                                                      |
| `learned.ts`, `schedules-repo.ts`                                | Learned requests (the last run's peak per project and command, plus 25%, rounded up to 64 MiB, never below the floor; an override wins field by field) and the two tables (`fleet_schedules`, `fleet_learned_requests`, migration `0002`)                                                                                                                          |
| `history.ts`                                                     | The 24-hour sparkline (5-minute peaks), the event list (200 per machine), the sampling tiers: 2 s while watched, 30 s with a job or a reservation, never otherwise. In memory: a restart starts both empty                                                                                                                                                         |
| `core.ts`, `service.ts`, `clock.ts`, `machine.ts`, `controls.ts` | The machines, the clock (schedules each new minute, samples, the ladder), the board's settings (reservation, schedule, pause, stop) and the card. `JobControl` (freeze, thaw, stop) is registered per machine by whoever runs its jobs: `server/features/sandboxes/fleet-link.ts` maps it to the runner's `pause` / `unpause` / `stop`                             |
| `resources.ts`, `placement.ts`                                   | The agent runtime's `PlacementPort` over the scheduler, and the `get_fleet_resources` source on the same object, built per caller: a fleet admin sees every machine, anyone else only the machines they paired; the rest are counted, never named                                                                                                                  |

**Policy** (ledger A3.15–A3.17, the second table below): `tags.ts`, `change-rules.ts`, `idle-policy.ts`, `capability.ts`,
`policy.ts`, `policy-dryrun.ts`, `policy-service.ts`, `policy-board.ts`, `policy-repo.ts` (migration `0003`).

Endpoints (`src/api/contract/fleet.ts`): `GET /v1/fleet`, `PUT …/machines/:machineId/reservation`, `PUT …/schedule`,
`PUT …/paused`, `POST …/jobs/:jobId/stop`, `GET /v1/fleet/policy`, `PUT /v1/fleet/policy` and `POST /v1/fleet/policy/preview` (`src/api/contract/fleet-policy.ts`), all
for the app's one person (the archived server mode's `FLEET_ADMIN_EMAILS` gate is gone, L.11).

## Policy: tags, change rules, idle-only machines, placement by capability

One gate, `gateVerdict` (`server/features/fleet/policy.ts`), answers "may this machine take this job now, and if not why".
The scheduler asks it for every candidate; the dry run asks it of a state that does not exist yet. The checks run in the
order of what a person can fix: a tag that bars the machine, what the job needs, the change window, then the machine's
person being at it. A hardware wait (`needs`) gives way to any wait a person can fix when the board names the closest
machine, and a job the policy holds is stepped over so it never keeps the jobs behind it from other machines (a job held
for room keeps its place in line).

| Piece                            | Rule                                                                                                                                                                                                                                                                                              |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tags (`tags.ts`)                 | `lab`, `production`, `kiosk` or the owner's own words (lower case, at most 8). A `kiosk` is never a target: the scheduler skips it and a job that names it is refused, until the tag is removed by hand                                                                                           |
| Change rules (`change-rules.ts`) | A rule belongs to a tag: `ask` forces the mode ceiling to `ask` for a job placed there (`Placed.modeCeiling`; `production` ships with it), `window` holds work until a window of business time opens. The strictest rule of the machine's tags wins                                               |
| Dry run (`policy-dryrun.ts`)     | `POST /v1/fleet/policy/preview` lists the running jobs that keep running or now ask, and the waiting jobs that would move, wait (with the reason) or be unblocked. It builds the changed state as a new value and applies nothing; the panel enables Apply only for a preview of exactly its form |
| Idle-only (`idle-policy.ts`)     | A machine marked idle-only takes a new job only while the worker's `IdleReport` says its person is away (`isAway`: locked screen, outside hours, or input idle past the threshold). No report, a report older than 90 s, or only unknown signals is NOT away. A running job is never touched      |
| Capability (`capability.ts`)     | A task's `needs` (OS, architecture, GPU vendor and VRAM) against the machine's `CapabilityReport`. A machine that never reported matches no need. No match queues the job with the reason (`needs`) instead of refusing it                                                                        |

Persistence: `fleet_machine_policy` (tags and the idle setting per machine) and `fleet_change_rules` (one JSON document),
migration `0003`. A restarted service reads them back through the same validators as a write.

The worker reads the signals in `packages/cli/src/worker/idle.ts` (Linux: logind's `IdleHint`, `IdleSinceHint` and
`LockedHint` of the active local seat session, no console session counting as locked; Windows: `GetLastInputInfo`
against `GetTickCount64` through PowerShell, and `LogonUI.exe` for the lock screen; plus the person's own hours) and in
`capabilities.ts` (`nvidia-smi` for GPUs). They only read: nothing moves the pointer or changes a setting. Sending them
in `hello` and `sys.stats` needs `WorkerSelfReport` and the worker handlers (A3.1's hub side), which this lane does not own.

Proof: `scripts/verify/fleet-policy.ts` runs every suite with its negative control or mutant.

## Operations: unblocking work, idle-while-waiting, orphans, notes

Ledger A3.25–A3.28, the four lines the 2026-11-15 rig starvation asked for. Migration `0004` (fleet) adds the
features column, `fleet_machine_slots`, `fleet_machine_notes` and `fleet_machine_note_revisions`; migration `0002`
(machines) adds `machine_leases.heartbeat_at`.

| Piece                                                     | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Slot holds (`slots.ts`, A3.28)                            | Two holds on every reservation, read by `roomIn`, so the scheduler's commit and the machine's own admission queue apply them alike. The **kept** slot (one slot's share of jobs, memory and cores) only `unblocking` work may use: a fix to the build's tooling or a gate starts at once with every other slot full. The **interactive** reserve, which `unattended` and `background` work (a long gate run) may never take. Defaults follow the job count (`defaultSlots`: kept from 3 jobs, interactive from 4); `PUT …/machines/:id/slots` sets them, and at least one slot stays open to every job. `unblocking` ranks first in both queues, and a job that only fits by taking a hold is refused at once (`neverFitsIn` per priority) |
| Inversion (`alarms.ts` `inversions`)                      | An urgent job (unblocking or interactive) short of room on every machine it could use, while a lower-priority job holds that room: both are named, the holder being the newest such job. Also for the head of a machine's own queue                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Idle-while-waiting (`alarms.ts` `idleAlarms`, A3.26)      | A job waiting past `alarmAfterMs` (60 s) while some machine is idle for it (up, admitting, calm, with room) is listed with every reason per idle machine: `pinned` (with the reason it stated, or none), `not-opted-in`, `gate` (a missing capability, the idle gate, a tag, a held slot) or `too-big`. Raised once per job as a machine event and an attention item for the session's person (`alerts.ts`, kind `parked`)                                                                                                                                                                                                                                                                                                                 |
| Soft pins (`scheduler.ts` `spillDue`)                     | A job that names a machine with no `pinReason` is a preference: after `spillAfterMs` (180 s, rq's `RQ_SPILL_AFTER`) it may go to any other machine that passes its gate and has room now, its own machine still first. A stated pin never moves, and a job that needs what only its machine has never moves because no other machine passes the gate                                                                                                                                                                                                                                                                                                                                                                                       |
| Declared features (`policy.ts` `missingFeature`)          | What a machine has that no report shows (`docker`, `git-history`, `firefox`, `home-paths`), declared in the policy (`features`), and a job's `needs.features`. Fit is what is declared against what is asked, never a guess from the command's text                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Orphans (`orphans.ts`, A3.27)                             | A job may carry `owner` (a lease and what it serves). The clock asks `LeaseLiveness` (the fleet's own `HeartbeatBook`, and the machine leases' `heartbeat_at`, beaten by every audited call): when the owner is dead, a `result` job keeps running and keeps its stored log (`logRef`); an `owner` job is stopped through the machine's job control after `orphanGraceMs` (60 s) and its slot freed (end `orphan-stopped`). The board lists every orphan and its outcome; `reattach` hands one to a new owner                                                                                                                                                                                                                              |
| Stored logs (`packages/tool-host/src/node/stored-log.ts`) | A command whose output goes straight to a file (its own descriptors, its own session), its exit code beside it, read by id from any process. The pipe a background process otherwise has dies with its host: the command is killed by SIGPIPE and its output is lost. POSIX only; Windows belongs to the Rust host                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Notes (`notes.ts`, A3.25)                                 | Notes on a machine with author, date and an AI-written mark; every edit adds a revision and keeps the text before it, and an edit names the revision it read. On the board, in `get_fleet_resources` (`notes`), written by agents with `note_fleet_machine`, and handed to whoever places work there (`FleetPlacement` answers a placed ticket with `briefing`)                                                                                                                                                                                                                                                                                                                                                                            |

Proof: `node scripts/verify/resources.ts --only A3.2` (the four lines' suites, each with its mutant or negative
control).

## Enforcement

| Where           | How                                                                                                                                                                                                                                                   | Code                                          |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Sandbox         | Docker `Memory` = `MemorySwap`, `NanoCpus`, `PidsLimit`, and `DeviceRequests` for admitted GPUs; the ladder freezes with `docker pause`                                                                                                               | `runner/src/template.ts`, `runner/src/gpu.ts` |
| Direct, Linux   | A transient `systemd-run [--user] --scope` per job with `MemoryMax`, `MemorySwapMax=0`, `CPUQuota`, `TasksMax` and `oom_score_adj` 1000, for each controller the user's systemd delegates; `prlimit` otherwise (weak); freeze with `systemctl freeze` | `packages/tool-host/src/node/enforce`         |
| Direct, Windows | A Job Object per job: a job-wide memory limit, a hard CPU rate cap, an active-process limit, `KILL_ON_JOB_CLOSE`, `TerminateJobObject` for the tree                                                                                                   | `src-tauri/tool-host/src/enforce`             |
| GPU             | Admission only: a request is checked against `nvidia-smi` (VRAM free, minus what admitted jobs declared)                                                                                                                                              | `runner/src/gpu.ts`                           |
| Full (SSH)      | Counted against the reservation (`containment: 'full'`), watched, never capped: the board says "monitor only"                                                                                                                                         | `admission-types.ts` `Containment`            |

The Node host probes once at start and reports `enforcement` (protocol 1.2) in `hello` and every `sys.stats`; the build host's
user manager delegates `memory pids`, so there memory and processes are hard and CPU is not capped. Not as root, a scope
also needs the user's bus (`DBUS_SESSION_BUS_ADDRESS`, or `$XDG_RUNTIME_DIR/bus`): a process outside any login session
(the WSL rig's jobs) sees the user manager's cgroup but cannot reach it, so there memory is weak (`prlimit`). The kill proofs
run only on the disposable target (`scripts/verify/enforce-target.ts`), never on the build host or the CI VM.

On a worker, a lease's request rides its session (`session.open.limits`, protocol 1.2: `memoryBytes`, `cores`,
optional `pids`; `leaseLimits` in `server/features/machines/leases.ts`). Direct: the worker's host wraps each command
and background process in it (the Node `cuck worker` through the table above; the Rust `tool-host --worker-stdio`
in a Job Object on Windows). Sandbox: the worker's runner uses its largest profile within the request
(`largestProfileWithin`) and refuses the session when none fits. Full sends none. Malformed limits refuse the session
on both workers rather than run it uncapped, and the lease's start event records what it was held to. Proof:
`packages/cli/src/worker/limits.test.ts`, `server/features/machines/placement.test.ts`,
`tests/unit/machines/limits.test.ts`, the Rust side test and `process::windows_tests` (windows shard), with seven
mutants in verify-machines.

<!-- feature: fleet -->

## The board: `src/features/fleet`

`FleetPage` shows ONE list of every machine (`list/`: `/v1/machines` merged with `/v1/fleet` by id, a row per
machine) and the open machine's details (`detail/`: `FleetPart`, then the paired machine's `MachinePart`), then the
queue for any machine. `board/` holds the fleet part's sections: how
firmly the machine holds a job and its GPUs (`Enforcement`), what runs with its containment, frozen badge, session
link and Stop (`Jobs`), the schedule and the reservation, schedule and pause controls (`Controls`,
`ScheduleDialog`), the 24-hour history and events (`History`), and the fleet-wide waiting list (`Waiting`). `ops/`
holds what needs a look across the fleet (`Operations`: idle-while-waiting alarms, inversions, orphans) and each card's
notes, declared features and slot holds (`MachineNotes`). The policy
section (`policy/`, a lazy chunk with its own catalog `src/copy/en/fleetPolicy.ts`) shows each machine's tags, idle-only
state and what it reported, the change rules, and the preview-then-apply dialogs (`PolicyDialog`, `RulesDialog`).

<!-- /feature -->

## The AI tool

`get_fleet_resources` (`packages/agent-runtime/src/tools/fleet`) is read-only and offered only when the host's
placement port also implements `FleetResourcesSource`; it returns each machine's notes. `note_fleet_machine` (effect
`memory`) adds or edits a note, marked AI-written, when the port also implements `FleetNotesSink`. It answers `withheld` for a machine outside the caller's reach,
and, to anyone but a fleet admin, for one that does not exist.

## Proof

`scripts/verify/resources.ts` (the resources verify, ledger A3.11) runs every suite with its negative control or mutant.
