# Automations: the durable queue, triggers and monitors

What lane cc28 (wave W3) built for long-horizon, unattended work (DESIGN.md § Long-horizon › Hooks into automation):
agent work as a durable queue that parks and resumes, the server's own triggers (schedules, signed webhooks in,
monitors) and their outputs (a report, a notification, a task, a branch ready for review, a signed webhook out). The
runtime's port is `QueuePort` (`packages/agent-runtime/src/contract/queue.ts`); the app's view is
`src/api/contract/automations.ts` and `src/api/contract/queue.ts`. See [agent sessions](agent-sessions.md) for the
turn loop and the engine these run beside.

## The durable queue (A2b.1)

`server/features/work-queue/` keeps agent work in `work_runs`, one row per run (a session's turn, a subagent, an
automation step), run AS its person: `principal.ts` rebuilds who they are in the run's organisation for every run, so
a person who left it, or a role that lost a permission, is checked again instead of trusted from when it was queued.

- **States** are the contract's: `queued → running → (parked → resumed → running)* → done | failed`, and the store
  refuses any other move (`canMove`).
- **The claim** (`store.ts`) is one compare-and-swap, `update … where id = (select … for update skip locked)`, so any
  number of workers in any number of processes never take the same run.
- **The lease.** A running run holds one (`holder`, `lease_expires_at`), renewed by the worker's heartbeat. Every write
  a worker makes is fenced on it: a worker whose lease expired is told `LeaseLost` and writes nothing.
- **Exactly once per step.** `advance(lease, step, effect)` commits a step's effect and the checkpoint that records it
  in ONE transaction. A worker killed mid-queue leaves either both or neither, and the next worker resumes from the
  checkpoint. A run's work before its first checkpoint (a model call) is not fenced: that is why the claim must be
  atomic (the negative control in the proofs).
- **Parking** (`park.ts`), checked when a run is claimed and again by the sweep:
  - `budget`: its ledger context's spend since it was queued reached `maxCostUsd`;
  - `account_limit`: it is pinned to one account and that account is at its limit;
  - `strict_pool_used_up`: every account of its own pool is used up, through the router's own `chooseAccount`. It
    never borrows another company's account.

  Work that needs a person or a machine parks itself by throwing `ParkSignal` (`waiting_on_person`, `machine_busy`).

- **The resume sweep** (`sweep.ts`) runs at boot and every `sweepMs`, in the process (it does not need the job
  worker). It puts every running run whose lease expired back to `queued`, and it resumes every parked run whose
  self-clearing reason has cleared. `resumeQueuedRun` is the person's resume, with a new cap for a budget.
- **Turns** (`turns.ts`): a `turn` run calls the sessions module's own `reply` with the RUN's id as the reply id, so a
  run claimed again after a crash re-attaches to the turn it started instead of sending the prompt twice. Resuming
  inside a turn is the engine's journal (A2.2). This is the whole bridge to sessions: no edit of the sessions module.
  A turn that has not started, for a session answering another reply now (this process's live turns), **waits**:
  the claim passes over it until the session is idle, and an executor that finds the session answering after the
  claim hands the run back unfailed (`RunNotReady`). The rule is `waits.ts`; the supervisor's queue-stuck check
  reads it too. (2026-11-29: the supervisor's nudge and its restart's "continue" were claimed while the session
  still answered, and failed "This session is already answering.".)
- **Follow-ups**: a run may carry `follow_up`, queued (deduplicated) in the same transaction that marks it done. An
  automation's outputs wait for its session's turn this way.
- Other modules register their kind of work with `setRunExecutor(services, kind, executor)`.

## Triggers and outputs (A2b.5)

`server/features/triggers/`: `automation_triggers` (each with a sealed signing secret), `automation_firings` (unique
on the trigger and the event key), `automation_outputs` (unique on the firing and the output's position) and
`automation_deliveries`.

- **Firing** (`fire.ts`) inserts the firing and queues its run in one transaction; the same event again inserts
  nothing. Event keys: `slot:<ms>`, `webhook:<webhook-id>`, `monitor:<episode>`.
- **Schedules** (`slots.ts`, `tick.ts`): every N minutes (counted from the epoch) or daily at `HH:MM` UTC. The tick,
  at boot and every `tickMs`, fires the LATEST passed slot once (a compare-and-swap on `last_slot` plus the firing's
  key); after downtime the slots it slept through are skipped, and a slot from before the schedule existed never fires.
- **Webhooks in** (`inbound.ts`, `signing.ts`): `POST /v1/hooks/automations/:triggerId`, plain HTTP because the
  signature covers the exact bytes. Standard Webhooks headers (`webhook-id`, `webhook-timestamp`,
  `webhook-signature`), compared in constant time. The answers: an unknown or non-webhook trigger 404, missing
  headers 400, a bad signature or a timestamp more than five minutes off 401, a replayed id 409 (even signed again),
  accepted 202.
- **What a firing does** (`executor.ts`):
  1. With a prompt, it starts a session in the trigger's mode and queues its turn. The outputs are the turn's
     follow-up, so they carry its answer.
  2. Each output is made with its checkpoint `output:<n>` (`outputs.ts`):
     - a report or a task: a row the panel lists. The server has no task store of its own yet;
     - a notification: the notifications module's `notify`, which also reaches push;
     - a branch for review: `CuckGitService` through the lanes' git (`review-branch.ts`);
     - an outgoing webhook: a delivery row and its job.
- **Webhooks out** (`outbound.ts`): the `triggers.deliver` job. Each attempt is claimed by its attempt count before
  it is sent, and signed afresh with the trigger's secret under the same `webhook-id`. A 2xx is delivered; anything
  else waits `retryDelaysMs[n - 1]` (5 s, 30 s, 2 min, 10 min, 1 h), and after the last the delivery is `failed`.
  Destinations go through the SSRF-safe client.

## Monitors (A2b.6)

`monitors.ts` and `probes.ts`. A check is healthy or not:

- **a URL:** its status (any 2xx, or the one expected);
- **a command:** its exit, in the project's sandbox, as the person;
- **a log:** whether a pattern is in its last 500 lines.

`debounce` failed checks in a row are a failing CONDITION, and it fires once (`monitor:<episode>`). A healthy check
ends it, so the next failure is a new episode. A healthy target fires nothing. The state moves with a
compare-and-swap on the last check.

<!-- feature: code -->

## The Code tab's panel

`src/features/code/panels/automations/`, a lazy side-bar tab:

- what is waiting or running: a waiting run says why, until when it clears by itself, and offers Resume;
- the triggers: a monitor shows its health;
- what they made: the outputs, and the outgoing webhooks with their attempts.

A small dialog makes a schedule, a webhook (its secret and address shown once) or a URL monitor. The API takes the
rest: commands, logs, tasks, review branches and outgoing webhooks.

<!-- /feature -->

## Proofs

| Line  | Proof                                                                                                                |
| ----- | -------------------------------------------------------------------------------------------------------------------- |
| A2b.1 | `node scripts/verify/queue.ts` (`server/features/work-queue/verify-queue-{park,claim,kill}.test.ts`)                 |
| A2b.5 | `node scripts/verify/triggers.ts` (`server/features/triggers/verify-triggers-*.test.ts`)                             |
| A2b.6 | `server/features/triggers/triggers-local.test.ts` (the engine); the server-mode verify-monitors is archived          |
| panel | `tests/browser/automations/automations-panel.test.tsx` (four states, desktop and phone width) <!-- feature: code --> |
