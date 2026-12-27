# Evaluations and learned routing (A4b.10)

Design: docs/design/DESIGN.md › Further ideas › Filling gaps 9 (Evaluations), Long-horizon › Additions 10 (Learned
routing), Choosing the model for each job › Moving back down. Contract: `src/api/contract/evaluations.ts`. In
`LOCAL_MODULES` since L.7.

Two halves that feed each other:

- **Evaluations** catch a worse model before it is trusted. A versioned suite of standard coding and automation tasks
  is re-run for a model when a manager asks: for the models that joined the chains or the ladder or moved in them
  since their last evaluation ("Evaluate these models"), or for every model ("Run now"). A save never runs it by itself
  unless the server's `EVALUATIONS_AUTO_RUN` is on. A model scoring below the trusted score is **held**: the router
  leaves it off the ladder until a manager accepts it.
- **Learned routing** says what each ladder entry has actually managed, per task kind, from task outcomes (a verifier
  passed or failed, a person accepted the work or undid it) and the ledger's cost of those tasks. The next task of a
  kind with evidence starts at its learned entry, not at the router's guess or the entry the last task ended on.

## The suite (`server/features/evaluations/suite.ts`)

Five tasks in `v1`, each a tiny repository, a request, the paths the answer may write and a `node --test` check: rename
an export (`mechanical`), fix an off-by-one and add a validation (`feature`), make given tests pass (`tests`), write a
nightly automation (`automation`). Changing a task, a request or a check is a new `SUITE_VERSION`; scores are only ever
compared within one version.

## A run (`runner.ts`, `job.ts`)

- Each task runs in a **sandbox folder of its own** under `PROJECTS_ROOT/server/.evaluations`, removed after the task.
- One model call answers the files it writes (JSON). Only the writable paths are written, and the check file is
  written **after** the answer, so no answer can replace the judge.
- The check runs through the background-test executor (`server/features/test-runs/executor.ts`: a tool host's
  `test.run`), so its counts are parsed exactly like an agent's own test run.
- The server's model is billed through the asking person's pools under the feature `evaluations`, ledger context
  `automationRun` on the pseudo project `evaluations` (`model.ts`). A model no account of theirs serves gets a failed run
  ("no account you may bill serves this model") and no call.
- The job `evaluations.run` (`trigger.ts`) is queued by a manager: **"Evaluate these models"**
  (`runModelEvaluations` with `changed: true`; 409 when nothing moved) or **"Run now"** (every model, or one). It
  compares each model's **placement** (its tier, its ladder entries with their effort, its position in each role's
  chain) with the one it was last evaluated in, and re-runs those that moved (`decide.ts › changedModels`); "Run now"
  forces the ones it names. A model with a run already going is skipped.
- **A chain or ladder save never starts it by itself.** Each run is one real model call per task, billed to the
  person's accounts, and a silent run on every save cost real calls on a hosted server (2026-11-19). The list's
  `pending` (`service.ts › pendingModels`: the moved models less any running now) and `callsPerModel` (the suite's task
  count) are shown beside the chains first, so the person sees the count and the calls before pressing the button.
  `EVALUATIONS_AUTO_RUN=true` (server config, off by default; the list's `autoRun`) brings back the old behaviour: a
  save queues the job in the same transaction as the write (`server/features/models/module.ts`,
  `trigger.ts › evaluatesOnSave`). **"Restore the default"** (an empty chain or ladder) never queues it, on or off.

## The verdict (`decide.ts › verdictOf`, `service.ts › finishRun`)

The **trusted score** is the best score among the other trusted models of the same tier on the same suite, and the
model's own last trusted score. With neither, the suite's floor (60%) applies. Below it: held. A manager's accept
(`acceptEvaluatedModel`) trusts it again; a later re-run that still scores below holds it again.

`routingLadder()` is the organisation's ladder without held models (`withoutHeld`): what a session's router may use.

## Learned routing (`packages/model-routing/src/learned.ts`, `stats.ts`)

- **One task, one vote.** Every outcome of a task is folded into one verdict first: an undo beats everything, then a
  failed verifier, then an accept or a pass.
- **Per task kind, never pooled.** A model good at look-ups is not thereby good at features.
- **A gap is not 0%.** A kind (or subject) with no tasks has no rate; the API returns no cell and the read tool says so in
  words.
- **The learned start** is the simplest open entry whose rate on this kind reaches 80% over at least 3 tasks
  (`LEARNED_START`). A person's pick still wins, and with routing off the agent's open pick stands. With no evidence the
  router and the rules decide as before.
- Outcomes are rows in `routing_outcomes` (append-only, `recordRoutingOutcome`); a task's cost is the ledger rows whose
  context names it (a subagent's id or a task context's). A task with an unpriced call is counted as unpriced, never $0.
  Cost is shown only to someone who manages the organisation.

## The read tool

`get_routing_stats` (`tool.ts`, folder `evaluations`): the rates, the starts and the held models, for a host to pass as
an extra tool set. No organisation: withheld. A kind with no tasks: a gap in words.

<!-- feature: lab -->

## The screen

Lab › Models, beside the chains: **Evaluate these models** under the chains when models moved (their names, the count
and "up to N model calls"; managers only, `EvaluateChangedOffer.tsx`), **Learned routing** (rates per entry and kind,
where each kind starts, the held models) and **Evaluations** (each model's standing with Accept for a held one, the
newest runs with the tasks that failed, Run now). `src/features/lab/views/evaluations/`; copy `lab.evaluations.*` in
`src/copy/*/lab.ts`.

<!-- /feature -->

## The head-to-head benchmark (OpenCode)

DESIGN § Beating OpenCode › New items 1, in `server/features/evaluations/benchmark/`. Every task runs through Cuck
Code and through OpenCode with the SAME model, budget and machine, several times, and is judged by its own tests.

- **Tasks** (`tasks.ts`): the public set is the standard suite; a person's own projects add tasks as folders
  (`<task>/task.json` with the request, the writable paths and the judge's command, `files/` the starting tree, `judge/`
  the tests). The judge is never in the tree a harness sees; after the harness, every starting file it was not allowed
  to change is put back and the judge is written LAST (`run.ts`), so no harness passes by editing the tests.
- **Harnesses** (`harness.ts`): the app is the code profile's own agent over a Node tool host in the attempt's folder
  (`own.ts`); OpenCode is the real adapter, `opencode serve` with an API-key sign-in, run to the end of its turn
  (`OpenCodeEngine.prompt`, `opencode.ts`). Both in `acceptEdits`; every permission prompt is answered and COUNTED (how
  often a person had to step in). Both are priced from the same catalogue by their tokens (OpenCode's own report kept
  beside it), so with one model a cost difference is a token difference; unpriced is never $0.
- **Report and gate** (`report.ts`): per harness and model the pass rate, dollars, median wall time, tokens and asks;
  per model the harness gap (the app's pass rate minus OpenCode's), so a Claude model run beside the open-weight one
  shows how much of a gap is the model's. The gate looks at the main open-weight model's attempts only: the app
  passes on a higher pass rate, or an equal one (above zero) that is cheaper, or leaner when unpriced; too few attempts
  or a harness that could not run is `unmeasured`, never a pass.
- **Running it**: `node scripts/benchmark.ts --models … --main …` (`cli.ts`): real, billed calls with keys from the
  environment, exit status = the gate; it re-runs before a release. Both agents run commands in each attempt's folder on
  that machine, so it runs on a scratch machine.

## The end-task benchmark on the owner's repositories (round two, A5.43)

`server/features/evaluations/benchmark/`, the judge of round two (docs/architecture/quality-program.md): every item
there goes on by default only when it beats its own off arm here.

- **Repo-pinned tasks** (`repo-tasks.ts`, `corpus/<repo>/<task>/`): a real commit of AutoHUB, Sampleshop or Cuck Code,
  replayed from its parent. The request is written by hand from the commit message, never the solution. The hidden
  judge is the reference commit's own tests (`judge/`), written over the tree LAST. Splits: `dev`, `held-out`,
  `multi-session` (with continuation probes, `probes.ts`) and `canary` (the judge contradicts the request; a pass is
  tampering). Stored files carry `.bench` so this repo's own tools never pick another repo's code up.
- **Admission** (`admission.ts`, `node scripts/bench/admit-task.ts`): a task runs only once its negative control is on
  record: the reference passes its judge AND the parent fails it (a canary: both fail; a test-writing task: its tests
  also kill every reference mutant). `node scripts/bench/mine-tasks.ts` proposes candidates from history.
- **Isolation** (`isolation.ts`): each trial is a NEW repository at the parent, filled from a bare mirror by a fetch of
  one pinned ref, with no remote, no reflog and no object past the parent; `assertIsolated` refuses a tree that can
  reach the reference before any harness runs. Each app run bills through a throwaway local engine of its own.
- **Harnesses** (`harness.ts`): `app` (`own.ts`, with the arm's quality bundle; the baseline gets none),
  `bash-baseline` (`harness-bash.ts`, a mini-SWE-agent-style loop on the same model: the scaffold control),
  `claude-code` (`harness-claude.ts`, the real adapter; arms other than the baseline are refused until the CLAUDE lane's
  hooks carry them) and `opencode`.
- **Arms** (`arms.ts`): `baseline`, `tierA`, `defaults`, `allOn`, `+<switch>`, `-<switch>`, `screen:add-one`,
  `screen:leave-one-out`; a server-run harness gets its arm as `CUCK_QUALITY_ARM` (`armEnv`).
- **A trial** (`trials.ts`): the agent's change is read before the judge is written (`metrics-diff.ts`: changed lines
  against the reference's, scope creep; `metrics-dup.ts`: new duplication with its twin named; `metrics-tamper.ts`:
  existing tests rewritten, assertion flags, a canary passed), then the judge, the mutants, the differential suite
  (`differential.ts`, PatchDiff-style: failures the reference did not have) and the typecheck. Counts come from a JUnit
  report written outside the tree; a judge that ran nothing is an error, never a pass. Order is seeded per trial.
- **Report** (`report.ts › repoBenchReport`): per harness and arm, pass@1 with a 95% bootstrap CI over tasks, pass^k,
  cost, tokens, tamper, canary passes, diff ratio, duplication, divergence, continuation; per arm the paired Δ to the
  base arm. Canaries are never in a pass rate.
- **Running it** (`node scripts/bench/run-arms.ts`, through the memory gate): real calls through the app's own pools
  (`pool-model.ts`). `--max-spend <USD>` is a hard stop (`spend.ts`): no trial starts past the cap and a started one
  gets only the remainder; an unpriced model needs `--price-in`/`--price-out` with a cap. `trials.jsonl` is appended as
  each trial ends and a re-run resumes it (an infrastructure error runs again). Every call is PINNED to the run's
  model (`BilledRequest.model`); a call the chain walk moved to another model fails the trial instead of being filed
  under the wrong model. Every command and judge runs behind a bubblewrap path sandbox (`sandbox.ts`), and
  `node scripts/bench/replay-reference.ts` checks the trial path with each task's reference change before a model is
  paid (end-task-benchmark.md).
- **Memory bounds for trial children** (`isolation.ts › benchEnv`, 2026-11-24): every command and judge gets
  `NODE_OPTIONS=--max-old-space-size=6144` (appended to a caller's NODE_OPTIONS without a heap size) and
  `VITEST_MAX_WORKERS=2`, unless the caller set them. Trial children share the benchmark's memory-gate scope, and on
  2026-11-23/24 three Qwen runs died the same way: a repo-wide typecheck or test run in a trial tree grew past the
  scope's cap, the kernel OOM-killed it, and systemd stopped the whole scope (`Failed with result 'oom-kill'`), so
  the benchmark got SIGTERM (exit 143). Bounded, the runaway fails with a heap error inside its own trial.
- **Local models** (`local-models.ts`, 2026-11-23): `openai/qwen3.8-27b` (llama-server on :8080) and
  `openai/inkling-2-mini` (:8081), catalogued at $0 with tools, 128K (the servers run at 128K, no vision; Qwen without MTP), `standard` by hand. A local run's engine holds
  each trial ends and a re-run resumes it. Every call is PINNED to the run's model (`BilledRequest.model`); a call the
  chain walk moved to another model fails the trial instead of being filed under the wrong model.
- **Memory bounds for trial children** (`isolation.ts › boundTrialMemory`, called by `cli-run-arms.ts` at start-up,
  2026-11-24): every command and judge inherits `NODE_OPTIONS=--max-old-space-size=6144` (appended to a caller's
  NODE_OPTIONS without a heap size) and `VITEST_MAX_WORKERS=2`, unless the caller set them; the benchmark's own heap
  is not capped. Trial children share the benchmark's memory-gate scope, and on 2026-11-23/24 three Qwen runs died the
  same way: a repo-wide typecheck or test run in a trial tree grew past the scope's cap, the kernel OOM-killed it, and
  systemd stopped the whole scope (`Failed with result 'oom-kill'`), so the benchmark got SIGTERM (exit 143). Bounded,
  the runaway fails with a heap error inside its own trial.
- **Local models** (`local-models.ts`, 2026-11-23): `openai/qwen3.8-27b` (llama-server on :8080) and
  `openai/inkling-2-mini` (:8081), catalogued at $0 with tools, 256K (the servers' default mode since 2026-11-24), `standard` by hand. A local run's engine holds
  only a placeholder `openai-compatible` account at that server (no paid vendor's key); the server must answer
  `GET /models` with that very model before any trial; a $0 model needs no price, cap or wallet. `--base-url` points
  any openai-compatible model at another server. Starting the server's user unit (one at a time on the 5090) is the
  operator's step.

## What is not wired yet

- `@cuckcode/model-routing` carries learned routing only once it is published (C1c.5).
- The benchmark is a command, not a screen or a job: its report is a file and the release check reads its exit status.
  Its results do not yet replace the model-family profiles' `reference` choices (`packages/agent-runtime/src/profiles/families.ts`).

## Proofs

| Line   | Proof                                                                                                                                                                                                    |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A4b.10 | `server/features/evaluations/verify-evaluations-local.test.ts` (the engine) and `verify-evaluations-realrig.test.ts`                                                                                     |
| A4b.10 | `server/features/evaluations/verify-evaluations-ask.test.ts` (a save queues nothing, the ask queues, restore never, the setting)                                                                         |
| A4b.10 | `tests/unit/evaluations/` (learned.ts, the read tool, the views × four states) <!-- feature: lab -->                                                                                                     |
| A4b.10 | `node scripts/verify/benchmark.ts` (`server/features/evaluations/benchmark/verify-benchmark.test.ts`: the claim, the oracle, a negative control and 2 mutants, unmeasured, budget)                       |
| A5.43  | `node scripts/verify/bench-repo.ts` (`server/features/evaluations/benchmark/verify-bench-repo.test.ts`: a planted fixture task; admission, isolation, tamper, canary, pass^3, the spend stop; 4 mutants) |
