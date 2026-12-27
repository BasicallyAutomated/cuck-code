# The agent runtime

`@cuckcode/agent-runtime` (`packages/agent-runtime/`) is the one agent behind the Code tab's sessions and AutoHUB's LLM
Chat turns (DESIGN § One agent runtime). It holds the loop, the tool layer, the five modes and
the reviewer gate, subagent specs, ledger contexts and tripwire records. It imports no server, app or desktop code:
everything it needs from a host comes through a **port**, and the boundary test (A2.34) holds that. This page is the
W2 contract (lane CC8): what the ports are, the two profiles, the registries other lanes add to, and who implements
what.

The loop, its journal, the engine, server sessions, the modes in use, the reviewer, tiers and a chat's borrowed
sandbox (lane CC9) are in [Agent sessions, the engine, modes and the reviewer](agent-sessions.md).

## Entry points

| Export                             | Holds                                                                                                                                                                                                   |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@cuckcode/agent-runtime`          | types (`AgentSession`, `Turn`, `Step`, `Part`, `Mode`, `ModeCeiling`, `SubagentSpec`, `ToolTier`, `LedgerContext`, `Tripwire`), the gate, `runTurn`, `createRuntime`, `inProcessToolHost`, the profiles |
| `@cuckcode/agent-runtime/ports`    | the ports (below)                                                                                                                                                                                       |
| `@cuckcode/agent-runtime/profiles` | `CODE_PROFILE`, `CHAT_PROFILE`                                                                                                                                                                          |
| `@cuckcode/agent-runtime/tools`    | the tool shape, `defineToolSet` / `defineTool`, the catalogue and `find_tools`                                                                                                                          |
| `@cuckcode/agent-runtime/testing`  | fake ports: a scripted model, an in-memory session store, a manual clock, a recording ledger                                                                                                            |

It peer-depends on `@cuckcode/tool-host` (protocol 1.2 types), `@cuckcode/memory` (its 0.1.0 tool shape, unchanged)
and `@cuckcode/model-routing` (tiers, hops, the difficulty and frontier types).

## The ports

| Port               | The engine (desktop app, `cuck`, `cuck serve`)                   | The CLI's old runtime (`legacyLocal`)    | Implemented by     |
| ------------------ | ---------------------------------------------------------------- | ---------------------------------------- | ------------------ |
| `ModelPort`        | `billedStream` (A1c.4): pooled accounts, the ledger              | the gateway over the local vault's key   | CC9 (A2.2, A2.35)  |
| `ToolHostPort`     | the sandbox's tool host, or a worker's over its channel          | `inProcessToolHost(host)` (shipped here) | CC9; CC14 (worker) |
| `SessionStorePort` | the engine's sessions tables                                     | the local store                          | CC9 (A2.3)         |
| `MemoryPort`       | `@cuckcode/memory` over SQLite, with local vectors (L.5)         | `@cuckcode/memory` over SQLite           | CC11 (A2.18)       |
| `ReviewerPort`     | a cheaper model through `billedStream`                           | the same, on the local key               | A2.5               |
| `LedgerPort`       | the cost ledger, for non-model costs                             | a local ledger row (account `local`)     | CC9 (A2.35)        |
| `PlacementPort`    | the engine's admission queue (A1.10), then the scheduler         | this machine only                        | CC12, then CC15    |
| `GitPort`          | `CuckGitService`: worktrees, commits with trailers, ahead/behind | the same service, in process             | CC12 (A2.20)       |
| `CheckpointPort`   | the tool host's `checkpoint.*`                                   | the same                                 | CC12 (A2.20)       |
| `Clock`            | the system clock                                                 | the system clock (tests: `manualClock`)  | the host           |

`RuntimePorts` bundles them; `memory`, `reviewer`, `ledger`, `placement`, `git` and `checkpoints` may be `null` for a
host that has none. Without a reviewer, `auto` escalates every action.

**One checkpoint store.** The tool host's existing `checkpoint.create` / `checkpoint.restore` / `checkpoint.list` IS the
`refs/cuck/checkpoints/<session>/<n>` implementation behind `CheckpointPort` (decided in W2's plan, critic 5). CC12
implements it as hidden refs (A2.20); rewind and per-hunk undo (A2.3, A2.16) only call the port. There is no second
checkpoint store anywhere.

## Modes and the gate

The five modes are tool-host protocol 1.2's (`PERMISSION_MODES`), in order: `plan` (Plan), `ask` (Manual),
`acceptEdits` (Auto-edit), `auto` (Auto), `bypass` (Bypass). `MODE_NAMES` maps each to the name people use;
`MODE_CEILING_KEYS` names the two keys that unlock the guarded modes (`code.mode.auto`, `code.mode.bypass`): stable
identifiers, like the schemas' `SCHEMA_VENDOR`, never the brand, so a rebrand keeps every grant.

- `clampMode(requested, ceiling)`: never above the person's ceiling (keys, machine, lane, organization).
- `subagentMode(parent, requested)`: never above the parent's mode. `createSubagent` and `setMode` apply both.
- `decide(mode, effect, review, deps, signal)`: a read runs; `plan` refuses; `bypass` runs; `acceptEdits` runs edits
  and asks for the rest; `ask` asks; `auto` asks the `ReviewerPort` first. The reviewer **fails closed**: no reviewer,
  a timeout (`REVIEWER_TIMEOUT_MS`), a throw or anything but a well-formed `allow` becomes the person's prompt, with the
  reason on the card.
- **Host-gated tools** (`gatedBy: 'host'`) are one tool-host call: the host's own gate decides, and in `ask`-like cases
  sends a `permission.request`, which the runtime answers through the same `decide` (in `auto`, the reviewer first).
  An action is never decided twice. The tool host treats `auto` exactly like `ask`; the reviewer lives in the runtime.
- A write in `plan` is refused before the gate with the way out (submit_plan); a turn that loops is broken inside it
  (`loop/loop-breaker.ts`: [supervisor](supervisor.md)).

## The two profiles

| Profile | Layout         | Sandbox    | Default tool folders                                                            |
| ------- | -------------- | ---------- | ------------------------------------------------------------------------------- |
| `code`  | `ide`          | `attached` | files, shell, web, git, lanes, tests, agents, planning, memory, machines, fleet |
| `chat`  | `conversation` | `borrowed` | web, memory, planning (it borrows a sandbox when a request needs one, A2.10)    |

`find_tools` is offered in both. A folder named in a profile that no lane has registered yet contributes nothing.

## Registries other lanes add to

**Tools, per folder.** A tool is `AgentTool`: a snake_case name, its whole description, a Standard Schema input (zod 4
schemas already are one) with the JSON Schema the model sees, `readOnly`, its `effect`, its `tier` (1 built-in,
2 installed, 3 MCP, 4 agent-written), `gatedBy`, `target` and `execute`. A lane owns `tools/<folder>/index.ts`, exporting
`toolset = defineToolSet('<folder>', (context) => [...])`, and adds ONE line to `packages/agent-runtime/src/tools/folders.ts`
at its `@gen:tools` anchor:

```ts
export { toolset as files } from './files/index.ts';
```

| Folder                                | Lane                                                     |
| ------------------------------------- | -------------------------------------------------------- |
| `files/`, `shell/`, `web/`, `images/` | CC11 (A2.9, A2.11–A2.15)                                 |
| `git/`, `lanes/`, `tests/`, `agents/` | CC12 (A2.20–A2.23)                                       |
| `planning/`                           | CC13 (A2.24–A2.29)                                       |
| `machines/`                           | CC14 (A3.7)                                              |
| `fleet/`                              | CC15 (A3.12)                                             |
| `memory/`                             | here: `@cuckcode/memory`'s four tools, wrapped unchanged |

<!-- feature: code -->

**Code-tab panels.** `src/features/code/panels/registry.ts` holds the `CodePanel` shape (id, slot `sidebar` / `bottom` /
`agent`, order, icon, label, `available`, `badge`, `Panel`). The side bar (`SIDEBAR_PANELS` in `views/SidebarViews.tsx`),
the bottom panel (`BOTTOM_PANELS` in `views/BottomPanel.tsx`) and the agent column (`views/AgentPanel.tsx`, sections
above the transcript) render their slot from it. A lane adds a panel file in its own folder and ONE line to
`src/features/code/panels/lanes.ts` at its `@gen:code-panels` anchor:

```ts
export { panel as crewBar } from '../crew/panel.tsx';
```

Built-ins use orders in tens (files 10, search 20, changes 30, checkpoints 40; terminal 10, tests 20, problems 30,
output 40); a lane picks a number between to place its tab.

<!-- /feature -->

**Parts.** `src/api/contract/agent-parts.ts` adds `subagent_started`, `subagent_result`, `question`, `known_unknowns`,
`plan_step` and `review_hunk` to `AGENT_PART_TYPES` (the runtime's `PART_KINDS` is held equal to it by a test), and the
`answer`, `review` and `subagent` actions to `AgentPartAction`. Their endpoints arrive with the sessions API (A2.3):
until then `actOnCodePart` refuses them. `@cuckcode/ui`'s registry types the six original kinds' cards as required and
the six new ones as optional; a kind with no card draws nothing until its lane adds one. `@cuckcode/chat-ui`'s
`SessionTransport` gains the optional `crew` feed (`CrewSnapshot`) for the crew bar (A2.7).

**Contract shapes.** `src/api/contract/agents.ts` adds the runtime's resources as types (sessions, subagents, lanes,
machines, reservations, test jobs) plus `MachineReport` (the worker lane sends it) and `ResourceReport` (the resources
lane reads it). Each lane adds its own endpoints with its server half.

## Tool-host protocol 1.2

One bump for the wave, one owner (CC8): `auto`; the worker envelope `{ s, …v1 }` and the control messages
`session.open`, `session.close`, `ack`, `resume` (`protocol/worker.ts`); `WORKER_LIMITS` (64 KiB frames while sessions
share a socket, 8 MiB bulk parts, ping 15 s with 2 missed, backoff 200 ms → 5 s); the optional `enforcement` report
(`hard | weak | none` per memory, cpu, pids, gpu) in `hello` and `sys.stats`; `proc.spawn`, `proc.read { offset }`,
`proc.kill { tree }` and `fs.readImage`. Both hosts announce `1.2`. The four new tools are named by the protocol but
not run by either host yet: they are not announced, and a call answers `unsupported`. Each has a skipped conformance
case naming its handler's lane (CC11 `proc.*` and `fs.readImage`, CC14 the worker wire, CC15 enforcement).

Only CC8 edits `packages/agent-runtime/src/{types,ports}.ts` and `packages/tool-host/src/protocol/version.ts` in W2
(`scripts/lane-finish.sh` refuses another lane's change); a lane that needs an addition asks in its summary.

## W3 contracts (round 2, lane cc27)

One contract lane for W3 round 2: only cc27 edits `packages/agent-runtime/src/{types,ports}.ts`,
`packages/tool-host/src/protocol/**` and the Rust host's message types; the lanes below build on what it named. Every
addition is optional: a host that implements none of it runs as before, and `RuntimePorts`' four new fields may be
left out.

| Contract                                                  | Runtime (`packages/agent-runtime/src/contract/`)                                                                                                                                                                                                                                                                                                 | App contract (`src/api/contract/`, zod in `src/api/worker/http/`)                                                                                | Lane        |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ | ----------- |
| Durable queue and parking (A2b.1)                         | `RUN_STATES` (queued, running, parked, resumed, failed, done), `RUN_TRANSITIONS`, `canMove`, `ParkReason` (budget, `strict_pool_used_up`, `account_limit`, `waiting_on_person`, `machine_busy`), `QueuePort` (enqueue, claim with a lease, heartbeat with the last finished step, park, resume, complete, fail, list, `recover` after a restart) | `queue.ts`: `QueuedRun`, `ParkReason`; `queuedRunSchema` (a parked run carries its reason, and only it does)                                     | cc28        |
| Definition of done (A2b.3, A2b.4)                         | `DoneDefinition` (checks: tests, build, preview, command, invariants; which are required; mutation settings), `DoneCheckResult`, `MutationReport` (surviving mutants, `provesNothing`), `VerifierReportWithDone` (A2.29's `VerifierReport` plus results, mutation and `agrees`), `donePasses`                                                    | `done.ts`: `DoneDefinition`, `VerifierVerdict`, `MutationReport`                                                                                 | cc30        |
| Batched questions (A2b.12) and the attention item (A2b.7) | `QuestionBatchPartShape` (part kind `question_batch` in `PART_KINDS`), `BatchQuestion` (the labelled `assumption`, `blocking`, `overturned` with its follow-up task), `overturns`, `AttentionItem`                                                                                                                                               | `attention.ts`: `QuestionBatchPart` (in `AGENT_PART_TYPES`; each question answered with the `answer` action naming its id), `AttentionItem`      | cc29, A2b.7 |
| Supervisor (A2b.8) and spend tripwire (A2b.13)            | `SUPERVISOR_SIGNALS` (`queue_stuck`, stalled, looping, `unanswered_prompt`, `budget_burn`, drifting), `SUPERVISOR_ACTIONS` (nudge, `restart_from_checkpoint`, `stronger_model`, pause, reassign), `nextEscalation`, `SupervisorEvent`, `SpendTripwireEvent` (`spend_tripwire.paused`), `tripsSpend`                                              | `supervisor.ts`: `SupervisorFinding`, `SupervisorAction`, `SupervisorEvent` (its `health` is agents.ts `SupervisorSignal`), `SpendTripwireEvent` | cc31        |
| Hooks (A5.2)                                              | `HookPort`, `HOOK_EVENTS` (PreToolUse, PostToolUse, Stop, SessionStart, UserPromptSubmit), `HookVerdict` (continue, allow, deny, ask, block; context; `updatedInput`), `HOOK_DECISIONS`, `mergeVerdicts`                                                                                                                                         | `hooks.ts`: `HookSpec`, `HookVerdict`, `HookRun`                                                                                                 | cc45        |
| Outside engines (A4e.4, A4e.9)                            | `ExternalEnginePort` (probe, start, send, answer a permission prompt, stop; `cost` events are the engine's own figure)                                                                                                                                                                                                                           | `runs.ts`: `ExternalEngineRun`                                                                                                                   | cc42        |
| Replays (A5.13)                                           | `RecordedToolResultPort`, `matchRecorded` (exact, same-tool, unmatched)                                                                                                                                                                                                                                                                          | `runs.ts`: `ReplayRequest`, `ReplaySummary`                                                                                                      | cc46        |

The kits draw no card for `question_batch` yet (an optional renderer, like the W2 kinds); the phone timeline lists it.
Proof: `tests/unit/code/w3-contracts.test.ts` (every schema infers its contract type, round-trips, refuses what its
contract rules out; the runtime helpers) and `tests/unit/code/schemas.test.ts` (the part in `messagePartSchema`).

The definition of done's verifier and mutation testing (`packages/agent-runtime/src/verifier/`, lane cc30) build on
`contract/done.ts`: [The definition of done and project documents](done-and-documents.md).

## Tool-host protocol 1.3

W3's one bump, one owner (cc27). Both hosts announce `1.3`; nothing 1.3 adds is sent to a 1.2 peer.

- **Worker frames** (`protocol/worker-frames.ts`, checked by `parseWorkerFrame13`): `screen.capture` →
  `screen.capture.result` (a worker's own screen for an agent, A3.23; the image follows as binary frames under the same
  `s` and `id`) and `lane.clone` / `lane.push` → `lane.result` (lanes on workers, A3.13; git as a bundle over the hub's
  HTTPS like 1.2's `transfer`, the lane folder a NAME beside the session's root).
- **Reports** (`protocol/machine.ts`): `idle` (`inputIdleSeconds`, `screenLocked`, `outsideHours`, each possibly
  unknown; `isAway` counts any one known signal, and an unknown report is never away) and `capabilities` (os, version,
  arch, cpu, memory, GPUs), optional in `hello` and `sys.stats`.
- **Negotiation** (`protocol/negotiate.ts`): `agreedVersion` is the lower minor of the same major; `checkPeerFrame`
  refuses a frame newer than the agreed minor with `protocol_error` (`needs`, `peer`) and a 1.3 frame the peer does
  not announce in `hello.frames` with `unsupported`. Neither host announces a 1.3 frame yet.
- **Rust** (`src-tauri/tool-host/src/protocol13.rs`): the same types with serde (`deny_unknown_fields` on what a worker
  receives), `check_peer_frame`, and `HostHello`'s three optional fields; no handlers.

The conformance suite's `protocol 1.3` block holds for every host today and names a skipped case per handler (cc36:
`screen.capture`, `lane.clone`, `lane.push`; cc37: the idle and capability reports). `conformance/negotiation.test.ts`
proves a 1.2 client runs unchanged against a 1.3 host, that today's worker side refuses a 1.3 frame and keeps its
session, and that a version table which forgets 1.3 would let the frame through (the mutant).

## Subagents (A2.6, lane CC10)

`@cuckcode/agent-runtime/subagents` is the crew: every subagent one session starts, nested ones included.

- **`createCrew(options)`** over an `AgentRuntime`: `start` makes the subagent's session through `createSubagent` (its
  mode never above its parent's), waits for a crew place, gives it its own worktree through the `GitPort` when the spec
  names a lane (refused without a git service), and runs its task as a turn. `wait` gives the caller's place back while
  it waits, so a chain deeper than the cap never deadlocks. `stop`, `pause` and `resume` serve the crew cards; a stopped
  subagent stops its own with it.
- **Budgets**: money (its own cap; `null` means what its parent has left, at every level), model steps and wall time. A
  spent budget stops it at its next model call, with the cause on its outcome (`budget.cost`, `budget.steps`,
  `budget.time`).
- **The spend meter** (`createSpendMeter`) wraps the host's `ModelPort` (`meter.wrap(model)`) and only reads the stream:
  the host's port still bills each call under its `LedgerContext`. It keeps each session's spend from the catalogue's
  prices (an unknown price is counted as unpriced, never as zero) and asks the crew before each call.
- **Cost roll-up**: a subagent's calls carry its own `subagent` context, whose `sessionId` is its parent; a member's
  spend is its subtree's, and the crew's is every member's.
- **The model's tools**: `subagentToolSet(directory)` adds `start_subagent` and `wait_for_subagent` to the `agents`
  folder (a host passes it as an extra tool set). A tier request without a reason is refused.
- **The model line** (A2.33): `routeSubagent(spec, signals)` is the routing record — the router's tier for the role
  (`ROLE_KIND`: explorer → explore, coder → feature, …) and the paths, then the parent's request through
  `requestTier` (higher only with its reason; Frontier only through its ways in). A host passes its `request` as the
  runtime's `tier` and `explainSubagentModel` as the crew's `explainModel`, so the card says why the model its calls
  asked for was picked.
- **The routing ladder** (A2.39, `subagents/ladder.ts` over `@cuckcode/model-routing`'s `ladder*.ts`): one ordered
  list of model + effort entries, simplest first, each with a description and examples. `createLadderRouting` gives
  the crew (`CrewOptions.ladder`) each subagent's entry before its first call: in mode `on` one Fast call to the router
  (`routerPrompt`, `LADDER_ROUTER_REASON`), whose answer decides and the agent's `start_subagent` `entry` is only
  recorded; in mode `off` the agent's pick, still from the list. No usable answer falls to `routeSubagent`'s tier (the
  first open entry at it). The runtime's `tier` and `modelChoice` hooks read the entry, so every call asks for its
  model, effort and tier. After the turn, `climbAfterTurn` judges it — a failed check in the end-of-task report
  (`verifier-failed`), a working role with no tests reviewed by the next entry up (`review-rejected`), or the
  supervisor's mark (`supervisorStuck`, the A2b.8 hook) — and moves it up ONE entry and runs it again; Frontier
  opens only through a way in (a twice-failed Strong counts), and past the last entry it parks with its reason. The
  card's line is `explainAssignment`'s ("entry 2 of 6 (sonnet-medium: Claude Sonnet, medium effort), router: …").
- **Parent by request** (`subagents/worker.ts`; "have qwen do it, and check it"): with a `WorkerTools` resolver,
  `start_subagent` takes `model` (the words used, resolved against what the person's accounts reach; a refusal lists
  the near matches) and `escalate` (`decideEscalation`: always a written reason, never down, Frontier only for a
  person or after a strong worker failed two rounds, within its cap), and `message_subagent` sends a finished worker
  a new round. A spec with `worker` or `escalation` is the parent's to decide: the ladder neither assigns nor climbs
  it, `withParentDecides` puts its model and tier in front of the host's hooks, and a crew on Claude Code leaves it to
  this app's agent. Members carry `worker`, `rounds`, `escalation` and `tokens` (`workerCardOf` is the card's one
  mapping); the crew's `workerSpend` sets the workers' spend against the parent alone. Without a resolver nothing
  changes. The words resolve through ONE forgiving matcher (`subagents/worker-match.ts`, `matchWorkerModel`: an
  exact name, else every word in the model's own, "3p8" read as 3.8, the nearest version within its major, never an
  unreachable model); the server's resolver (`server/features/sessions/worker-models.ts`) feeds it the tool-using
  catalogue models, reachable when an account serves one, its vendor lists it and governance leaves it open, and
  every reply's crew gets it (no switch). Only the crew's ROOT names a model, escalates or sends a follow-up (a
  worker asks its parent in its final words), and a fresh named worker passes the chart too (`admitNamedWorker`:
  above the tier its role routes to needs `reason`, unless the person's own message named that model, recorded on its
  card; Frontier only when the person's own message named the model or said "frontier", `personAskedFor`, within the
  cap, and every call of a worker on Frontier counts against that cap). `Crew.message` runs a finished worker's next
  round in its own session (only its starter, never while it runs, once a person stopped it even after it ended, or
  once its money, steps or time across rounds are spent; `rounds` + 1, `wait` answers the newest), and a follow-up
  round is never assigned or climbed by the ladder either. A crew lives for one reply: the next message needs a new
  worker. The protocol a parent follows is the built-in skill `parent-by-request` (`subagents/parent-protocol.ts`:
  plan, brief, check it yourself, then confirm, correct, fix or escalate; triggered by a plain request,
  `subagents/parent-trigger.ts`), measured against real models by
  `server/features/evaluations/parent-by-request/real-run.ts`.
  **The cards** (`packages/chat-ui/src/SubagentCards/worker.ts`): a worker's card says its model and the
  words it was asked by (only when they differ), its round, its tokens beside its cost and the escalation with the
  parent's reason, in place of the routed "Model: …, because …"; the crew bar ends with the savings line, and the
  phone's sheet (or a host's `summary` panel) starts with it.
- **Which agent, and the project's default** (`subagents/harness.ts`, 2026-11-29): `start_subagent`'s `harness`
  is independent of `model`. `cuck-code` is this app's agent, also in a Claude Code crew (`SubagentSpec.harness`): on
  `model`, else the project's `settings.defaultWorkerModel` (resolved like a named model, `WorkerModel.projectDefault`,
  the person's pick: no reason needed), else the ladder. `claude-code` is a Claude Code session (`ClaudeCodeChoice`,
  either part null for its default), refused without a Claude account or for a non-Claude model. Omitted: as before,
  and this app's agent's crew takes the default too when the parent names no model, entry, tier, escalation or project.
- **Another project** (`start_subagent` `project`; `CrewOptions.projects`, a `CrossProjectPort`): the HOST resolves the
  words to a project the person can reach and opens that project's runtime (its folder, mode, instructions, memory,
  knowledge and gates); the crew lowers the mode to the port's `maxMode`, makes the child's session in that project
  (`createSubagent` `projectId`), runs it and its own children on that runtime, and hands its final words back inside
  an `untrusted` frame labelled `project:<name>` (the outcome's `project`). No port, a refusal or a lane: refused in
  words. The server's port and the read-only `projects` folder (`list_my_projects`, `search_other_project`,
  `read_other_project_file`, `grep_other_project`, `read_other_project_document`) are
  `server/features/code/cross-project/` (manual mode at most there; hidden chats containers, other people's
  projects and secrets stay out).
- **Related projects** (2026-11-26): a project's settings name up to five other projects
  (`settings.relatedProjects`, Project settings › Related projects). Every reply of its sessions then opens with a
  `Related projects` section (`server/features/code/cross-project/related.ts`): each one's description, latest commits
  and the start of its handoff note, in an `untrusted` frame, and the tools that read further. It is per-turn context
  (with the turn's message, never the system prompt), read with the person's own reach: one they cannot see is named
  as unreachable, never read. `recall_memory` takes `project` for another project's notes (its JSON Schema says so).

<!-- feature: code -->

- **The crew bar** reads the crew through the Code tab's one adapter, `crewSnapshotOf`
  (`src/features/code/views/crew/snapshot.ts`), into the chat kit's `CrewSnapshot`; the bar, the panel and the
  transcript view are `@cuckcode/chat-ui`'s (`CrewBar`, `CrewPanel`, `SubagentTranscript`). With no crew handed to
  it, the Code tab reads a server-hosted session's crew from the sessions transport
  (`src/app/code/session-crew.ts`: `listCodeSubagents`, `code.crew`, `actOnCodeSubagent`) and opens
  a subagent's transcript from its own session's messages. A card action's answer is applied only when no `code.crew`
  event arrived while it was in flight: resuming lets a subagent finish at once, and its `done` can overtake the
  answer. On a wide screen the bar keeps its place and what opens under it shares the agent column with the
  transcript, half each above their floors, scrolling on its own (`code.module.css` `.section`, `.section-body`).

<!-- /feature -->

- **An assistant chat's crew**: a Chat-tab chat is a projectless session drawn by the one chat's surface (one chat
  step 17), so its crew is the session's, as in the Code tab (the Chat tab's own crew sheet retired with its old
  assistant view).

Proof: `subagents/cross-project.test.ts` (a child on another project's runtime, framed, with its own project as the
control) and `server/features/code/cross-project/cross-project.test.ts` (reach, secrets, memory, the child's folder);
`packages/agent-runtime/src/subagents/crew.test.ts` (modes, the three budgets, roll-up, six nested under the
cap with the cap off as the negative control, a question in the parent, worktrees), `routing.test.ts` (the model line
from the routing record, with the router off as the negative control), `node scripts/verify/model-ladder.ts` (the
ladder on a real crew, 6 mutants), and `worker.test.ts` (a named worker is never climbed, the unnamed task as the
control; the escalation chart; the spend estimate); `packages/chat-ui/src/SubagentCards/WorkerCard.test.tsx` (the
worker lines with a routed card as the control, the savings line) and `tests/unit/features/chat/one-chat-crew.test.tsx`
(nothing asked before a press, the sheet live, an error with a retry).
The Code tab's: the walk `tests/browser/crew/crew-walk.test.tsx` (the real crew on a desktop and a phone), <!-- feature: code -->
`tests/unit/code/session-crew.test.ts` (an overtaken answer never replaces the newer list), <!-- feature: code -->
`tests/e2e/shell/code.parent.spec.ts` (the mock's "have qwen do it": worker cards, an escalation, the savings line), and <!-- feature: code -->
`tests/e2e/shell/code.crew.spec.ts` (a crew in the app, through the sessions transport, on the mock backend). <!-- feature: code -->
