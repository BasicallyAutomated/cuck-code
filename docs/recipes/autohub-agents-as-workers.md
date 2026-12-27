# AutoHUB agents as workers

Every AutoHUB agent can carry the tool host as a **built-in worker**: no `cuck` CLI on the agent machine, and the
agent only takes work, over its own outbound connection to this app's worker gateway. The linked hub pairs each agent
for you (capability `hubWorkers`): nobody pastes a pairing code per machine. How it works:
[devices › Hub-linked workers](../architecture/devices-and-credentials.md#hub-linked-workers-built-in-workers-in-autohub-agents-2026-11-21).

## Steps: using it

1. **Link the app to AutoHUB** (Settings › AutoHUB). The app offers `hubWorkers` from then on.
2. **Keep the worker gateway serving** (Settings › Machines: Accept workers on, a network address). A pairing code
   is refused `gateway-down` while the gateway has no address, `not-accepting` while Accept workers is off.
3. **Switch the agents on at the hub** ("Every agent is a Cuck Code worker" in AutoHUB's Admin › Agents). For each
   agent the hub asks this app for a code (`workers.pairingCode`), pushes it to the agent, and the agent's worker
   dials the gateway, pinned to the certificate fingerprint the answer named. It is accepted at once at **Sandbox**,
   owned by you, named after the agent's hostname, one machine per agent (the same entry the hub's `hubMachines`
   list shows: `hub-<hash>`). Raise a machine's ceiling in Settings › Machines when it needs Direct or Full.
4. **See where each agent is**: the hub reads `workers.status` (connected, pairing, offline, refused with why, not
   paired); the machines list says `pairedVia: hub` and the agent's id.
5. **Give a built-in worker its local inputs**: a device with no CLI cannot run `cuck tree inputs set`, so set its
   source here: `PUT /v1/machines/:machineId/worktree-input-sources/:projectId` (`setDeviceInputSource`). A system or
   credential folder is refused (`isForbiddenInputSource`); the source goes with every `tree.create` to that device.
   A CLI worker keeps its own sources (the route answers `conflict`).
6. **Stop workers**: `workers.stop` from a hub stops that hub's own workers (the primary's too): the leases on its
   agents and their built-in workers end (`killed`), no lease opens on them and it gets no code until its
   `workers.resume`; another hub's workers and the person's own keep working. Accept workers off here (the person's
   own switch; no hub turns it) stops every worker the same way until it is on again. SSH machines are not workers and
   keep working.

## Steps: changing how it works (code)

1. **The ops** are answered by `server/features/app-link/ops/hub-workers.ts` with the wire's own strict parser
   (`parseHubWorkersRequest`), then by `HubWorkers` (`server/features/machines/hub-workers.ts`).
2. **Pairing rules** live in `server/features/machines/pairing.ts` (`createHubPairingCode`, the hub branch of
   `authenticate`): one live code per agent, one machine per agent, the fingerprint a machine already reported kept,
   a re-pair ending what the old key held (`MachinesService.rekeyed`).
3. **The stop** is `MachinesService.useStopped` (checked when a lease opens) and `killWorkerLeases`.
4. **What a worker sends** is checked by `packages/tool-host/src/protocol/validate-worker-up.ts` before the hub acts
   on it; a new worker frame gets a strict parser there and a case in the fuzz test.
5. **A tool that runs on a machine** declares `machineOf` (`packages/agent-runtime/src/tools/types.ts`), so an action
   on a second machine after another machine's output goes past the automatic reviewer
   (`packages/agent-runtime/src/gate/cross-machine.ts`).

## Tests to add

- A pairing, status, stop or source behaviour: a case in `server/features/machines/verify-hub-workers.test.ts` (the
  real server, a fake linked hub, an in-process worker through the gateway) and a mutant in
  `server/features/machines/verify-hub-workers-mutants.sh` that the case catches.
- A behaviour of the built-in (Rust) worker itself: a case in `server/features/machines/verify-rust-worker.test.ts`
  (the real `tool-host` binary over its pipe, `TOOL_HOST_RUST_BIN` set) and a mutant in
  `server/features/machines/verify-rust-worker-mutants.sh`; its unit cases in `cargo test -p app-tool-host`.
- A worker frame: `tests/node/worker-wire/worker-up-fuzz.test.ts` (fast-check: refused or bounded, never a throw).
- The cross-machine check: `tests/unit/machines/cross-machine.test.ts`; the untrusted envelope:
  `tests/unit/machines/worker-output-untrusted.test.ts`.

**Done when:** `pnpm verify` is green, the proof passes and `verify-hub-workers-mutants.sh` reports every mutant
caught.
