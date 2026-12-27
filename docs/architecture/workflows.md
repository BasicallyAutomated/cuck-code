# Workflows

A workflow is a small orchestration script an agent (or a person) writes for a repetitive job: patch until the tests
pass, fix each failing file, poll until a build is green. It is the same shape as an agent's own workflow scripts:
`agent()`, `parallel()`, `pipeline()`, four loops, `verify()` and `askHuman()`. The design is
DESIGN § Loops, custom harnesses and agent-designed workflows; the ledger lines are A4g.1–A4g.7,
A4g.11 and A4g.12.

## The pieces

| Where                                           | What                                                                                                          |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `packages/agent-runtime/src/workflows/`         | The runner, no I/O: driver, need and loop checks, tiers, cache keys, description check, diff, placement, kits |
| `packages/agent-runtime/src/harnesses/`         | The harness contract: a spec, a task's setup under it, a run's limits                                         |
| `server/features/workflows/`                    | Saving and versions, the libraries, runs, questions, chains, placement policies, kits                         |
| `server/features/harnesses/`                    | Harnesses per project (mounted by the workflows module; its table is that module's migration 0003)            |
| `server/features/supervisor/workflow-loops.ts`  | The supervisor's rule for a loop that does not converge                                                       |
| `src/api/contract/workflows.ts`                 | The eighteen endpoints (workflows, library, forks, diffs, kits, placement policies, harnesses)                |
| `src/features/code/views/workflows/`            | The Workflows tab in the Code tab's side bar (a lazy chunk; server projects only) <!-- feature: code -->      |
| `src/features/code/views/harnesses/`            | The harnesses section inside that tab <!-- feature: code -->                                                  |
| `server/features/workflows/verify-workflows.ts` | The proof (`node scripts/verify/workflows.ts`), with ./verify-library.ts                                      |

## A script

```js
export default async function (wf, args) {
  return wf.repeatUntil('fix', { max: 3, until: (check) => check.ok }, async (round, w) => {
    await w.agent('patch', { prompt: 'Make the failing test pass', tier: 'standard' });
    return w.verify('tests', 'node --test');
  });
}
```

- `agent(id, { prompt, tier | difficulty, reason?, system? })`: one model call. A step names a tier (`fast`, `standard`,
  `strong`, `frontier`) or a difficulty (`trivial` … `frontier`, mapped to its tier). A step that names neither is refused.
- `verify(id, command, { cwd?, timeoutSeconds? })`: a command in the project's sandbox; `{ ok, exitCode, output }`.
- `askHuman(id, question, { choices? })`: the run stops `waiting`; a person answers in the tab, and the next run goes on.
- `parallel([...thunks])`, `pipeline([...stages], initial)`.
- `call(id, name, args)` (A4g.12): runs another workflow of the project the version declares in `chain.calls`; it
  answers `{ runId, status, result }`. Never cached; a chain of calls is at most 4 deep.
- `output(name, value)` (A4g.12): publishes an output the version declares in `chain.outputs`. Never cached.
- Loops (A4g.1). Each one's body gets its round and a scoped `wf`; every step inside must use that scoped `wf`:
  - `repeatUntil(id, { max, until }, body)`: `max` is required (1–100); it stops at the max or when `until` holds.
  - `forEach(id, items, { concurrency }, body)`: at most 500 items, at most 16 at a time.
  - `every(id, { intervalMs | nextMs, ceilingMs, max, until? }, body)`: each round after the first waits on the runner's
    clock (inline up to 10 minutes on the server; longer waits need a scheduled run, not built yet).
  - `converge(id, { max, score?, stableRounds? }, body)`: stops after two quiet rounds (the same result, or no better
    score). A loop that uses every round without settling reports `stuck`, which the run raises as `loop.stuck`.

A step's key is its loop path and its id (`fix#2/patch`). Two steps with one key fail the pass.

## How a run works (A4g.2)

Replay, pass by pass. Each pass execs `node -e <boot> <chunks>` in the sandbox: the driver, the script and the
journal of every step answered so far ride as base64 arguments (the runner's exec takes argv only). A step in the
journal resolves at once; one that is not becomes a **need**, and when the script can go no further the pass prints
its needs and exits. The host:

1. reads each need field by field (the script runs where the host does not trust it), and checks its loops: a round
   at or past its loop's max, a max over the ceiling or a max that changed is refused, so a script that edits the
   driver still cannot loop past its max;
2. decides each agent step's tier (A4g.6, below);
3. answers it from the step cache, or runs it through its ports, and caches it;
4. runs the next pass.

**Code never runs in the server's process.** The runner refuses any code host that is not a sandbox before its first
pass. The server has no other code host: `server/features/workflows/code-host.ts` execs in the project's sandbox, and
local mode (no sandbox) refuses workflows.

**The step cache** is per workflow, keyed by SHA-256 of what a step was asked (kind, key, tier, prompt, system; a
question's text and choices). An edited workflow re-runs only the steps whose inputs changed, and the steps whose
prompts carry their new answers. Checks and waits are never cached. Time and randomness are frozen per run.

## Tiers in workflows (A4g.6)

- Each agent step names a tier or a difficulty.
- Frontier inside a loop or a for-each needs a `reason` (at least a few words); without one the run is refused before
  any model call.
- A run stops at 3 Frontier steps (the session's Frontier cap), which also catches a loop a script unrolled by hand.

## Saving, versions and libraries (A4g.3)

- A workflow is saved per project by name. A changed script is the next version; an unchanged save adds none.
  Versions are never edited or deleted.
- Reading needs the project; saving, running and answering need the right to work in it.
- Promoting copies one version's script, frozen, into a library: the organisation's (`projects.manage`) or the
  server's (`server.manage`), two levels kept from server mode that are both the app's one person's (A4g.3: per app or
  project). Promoting the same name again replaces that library's entry.
- Visibility: every library and project row is the app's one person's.

## Proof

`node scripts/verify/workflows.ts` (through `rq --rig <docker-host>`: it needs Docker and `cc-sandbox-node:24`), each check
with a mutant it catches: a repeat-until loop stops at its maximum rounds; an edited workflow re-runs only the changed
steps; workflow code cannot run in the server's process; a Frontier step inside a loop without a reason is refused; a
saved workflow is versioned and promotable to the org library; then the library half (./verify-library.ts): a note
required, a fork's parent and diff, a false description flagged, a chain started on an output without polling, a
policy swap moving jobs to a second real runner, the supervisor flagging a stuck loop, a harness limiting a task and a
run, a proposal waiting for acceptance, a weak kit refused and a proven kit reused. The runner's own tests are in
`tests/node/agent-runtime/workflows/` (real child-process passes).

## The library (A4g.11)

- A version is the script AND how it works (`how`: a summary, the steps it names, the for-each loops it fans out
  over, what it waits on, what it changes and which machines it uses), the chain it declares and the placement policy
  it names. A change to any of them is the next version, and a new version must say what changed and why: a save
  without a note (three plain words at least) is refused.
- At save the description is checked against the script's outline (its string-literal step ids, read without
  running it): a step the script lacks, a fan-out that is not a for-each, a wait on nothing, a step left out. The
  flags are kept with the version and shown beside it. After a run, steps it took that the description never names
  are flagged too (a step id built at run time is only seen then).
- Search: words in a name, a description or how it works, over the organisation's and the server's libraries and
  the project's own workflows. Fork: a library entry or another project's version becomes a new workflow whose
  version 1 is the parent's script unchanged; it records its parent (`forkedFrom`), and `diff/parent` shows the
  latest version against it line by line.

## Chains and placement (A4g.12)

- A version declares the outputs it publishes and the other workflows' outputs it waits on
  (`chain.waitsOn: [{ workflow, output }]`). When a run publishes an output, it is recorded
  (`code_workflow_outputs`) and every workflow whose latest version waits on it starts at once, with
  `{ trigger: { workflow, output, value } }` as its arguments and the output as its trigger. The publish is the
  start: nothing polls. The started run is in-process today (durable starts through the jobs queue: Intake).
- A placement policy is the project's own, named and versioned (`code_placement_policies`): rules
  `{ kind: pass | verify | any, steps, machine }` and a fallback; a machine is a sandbox runner. A version names a
  policy and never repeats its rules, so a new version of the policy moves every flow that uses it. Each run records
  where each job ran.

## Harnesses (A4g.4)

A harness is the setup for one kind of work: instructions and roles, tools (allow, then deny: deny wins), tiers,
its default mode and ceiling, hooks, verifier steps, loop policy, budget and definition of done. A person's save is
active at once; an agent's proposal waits until a person accepts it (or rejects it, saying why). A task picks one by
name and gets its setup (`task-setup`: its tools, mode, tier and budget limited by it). A workflow run that names one
is limited by its tiers, its loop rounds, its agent steps and its Frontier budget. Wiring a session's tasks to a
harness is the sessions' (their tool, mode and budget hooks).

## Checking kits (A4g.5)

For a repetitive job the agent writes a kit: fixtures, goldens, a reference subject and a check, plus mutants it
plants. The server writes it into the sandbox (`/tmp/workflow-kit`, never the project's tree) and proves it with the
verifier's own mutation testing (`runMutation`): the check must pass on the subject, catch every planted mutant and
catch the verifier's own. A refused kit is kept with why; the newest proven one is written into each sandbox a run
checks in (and removed after), so the job loops item by item against it and the next batch reuses it as it is.

## The supervisor (A4g.7)

A run whose converge loop used every round without settling raises `loop.stuck`. The run hands it to the supervisor
(`superviseStuckLoops`), which files a high-urgency inbox item, writes a `looping` step with the pause rung on the
workflow's target (`workflow:<id>`, red) and holds the workflow: its next run is refused until the item is dealt with.

Not built yet: waits longer than 10 minutes, durable chained starts, and an agent tool that proposes harnesses.
