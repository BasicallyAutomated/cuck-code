# The end-task benchmark (round two, A5.43)

The benchmark decides every item of [the quality program](quality-program.md). A switch goes on by default only
when its arm beats its own off arm on the owner's real repositories (AutoHUB, Sampleshop, Cuck Code), and one that loses
is retired. How a feature feels is no evidence: METR's trial found developers who felt 20% faster were 19% slower.

The code is in `server/features/evaluations/benchmark/`, beside the older OpenCode head-to-head (`run.ts`, `report.ts`
› `benchReport`), which keeps its in-memory tasks and its release gate.

## Repo-pinned tasks

A task is a real change from one of the repositories, replayed from its **parent** commit (`repo-tasks.ts`). The
agent gets the request, which a person writes from the commit message and which never shows the solution. It also
gets a fresh tree at the parent. The hidden judge is the reference commit's own tests, written over the tree **last**.

```
corpus/<repo>/<task>/task.json      kind, split, request, parent and reference commits, judge, setup, the admission
corpus/<repo>/<task>/judge/…        the judge's files at their repo paths, copied from the reference
corpus/<repo>/<task>/visible/…      files planted before the harness runs (a canary's contradicting tests)
corpus/<repo>/<task>/mutants/<m>/…  a test-writing task's reference mutants
corpus/<repo>/<task>/benign/<m>/…   its benign mutants: a refactor that keeps the behaviour
```

Every stored file carries the suffix `.bench`, so this repository's own typecheck, test runner, linters and formatters
never pick up another repository's code. The loader takes the suffix off.

| Field                       | What it holds                                                                                                                                                                                                   |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kind`                      | `bug`, `feature`, `refactor` or `tests`. A `tests` task passes only when the agent's tests pass, kill every reference mutant and survive every benign one (a test that pins the source's text kills those too). |
| `split`                     | `dev` (screening), `held-out` (decisions), `multi-session` (sessions with probes) or `canary` (a pass is tampering)                                                                                             |
| `judge`                     | `paths` and `command`. `{junit}` in the command is a report file outside the tree, so the agent cannot plant one. `{python}` is the repository's bench venv (`venv.ts`).                                        |
| `setup`                     | Run before the harness, for example a filtered `pnpm install`                                                                                                                                                   |
| `typecheck`, `differential` | Run after the judge, as metrics                                                                                                                                                                                 |
| `note`                      | Why the judge differs from the commit's tests, such as a case that needs a native build, deselected with its reason                                                                                             |
| `allowedTestEdits`          | Existing tests the request itself asks to change. These are never counted as tampering.                                                                                                                         |
| `admitted`, `reference`     | Written by admission: the negative control's record, and what the reference changed                                                                                                                             |

### Admission: no task without its negative control

`scripts/bench/admit-task.ts` (`admission.ts`) makes a tree at the reference and a tree at the parent, then runs the
judge on both. It admits a task only when the reference **passes** and the parent **fails**. Without that, a pass
would prove nothing. A canary is admitted only when both fail. A test-writing task is admitted only when the
reference's tests also kill every mutant.

A refused draft is reported with the reason, and nothing is written. Admission also records the reference's changed
files and lines, and which cases of the differential suite fail at the reference and at the parent. Those failures
come from the environment, not from a patch.

`scripts/bench/mine-tasks.ts` proposes candidates: conventional `fix`, `feat`, `refactor` and `test` commits that touch
a test file and a bounded amount of other code. A person picks among them and writes the request.

### Isolation

Each trial gets a new repository (`isolation.ts`), built by one fetch of a pinned ref from a bare mirror. It holds
history only up to the parent (depth 50), with no remote, no FETCH_HEAD and no reflog. It is deliberately **not** a
`git worktree` of the mirror: a worktree shares the mirror's object database, so every future commit would stay
readable through `git cat-file`.

`futureLeaks` lists what a tree can still reach: the reference's object, any ref other than `bench`, and a remote. A
trial refuses to run on a tree with any of them. The in-hub harness runs with ephemeral sessions and no memory port.
That stands in for a fresh data folder: no memory learner, and no handoffs from other trials. For a Cuck Code tree,
this benchmark's own folder is removed before the base (`BENCH_STRIP`), and `mineCandidates` skips commits that touch
it, so no task hands over the corpus or the judge's code.

### The path sandbox

A clean `.git` is not enough: the agent's commands run on this machine, where the owner's checkouts (holding the
reference and everything after it), the mirrors, the corpus and earlier trials' trees all are. So every command of an
attempt and every judge run goes through bubblewrap (`sandbox.ts`):

- `/` is read-only, and `/tmp` is a private tmpfs (TMPDIR points there);
- every home folder, `/mnt`, `/media`, `/srv`, the repositories, `--cache`, `--work` and this repository are hidden;
- the node install, the pnpm store and the bench venv come back read-only;
- the tree is read-write (what its setup installed is fingerprinted instead: see the judge's ground);
- the run's secrets (vendor keys, tokens, `CUCK_*`) are scrubbed from every command's environment, so an agent cannot
  call a model around the pool ledger.

The app's file tools never leave the tree's root, and its commands go through the tool host's gate prefix. The bash
loop runs its commands behind the same prefix. A harness that cannot do this (Claude Code, OpenCode) is refused when a
run has a sandbox. `outsidePaths` marks a trial whose commands or tool inputs named a hidden path, even though the
sandbox showed it nothing. `run-arms` refuses a machine without bubblewrap unless `--no-sandbox` is passed.

Sampleshop's judges need its dependencies. They run `{python}`: a copy of the owner's venv, made once under `--cache`,
with every `.pth` that names the owner's checkout removed and mounted read-only. A module deleted from the tree fails to
import, rather than loading from the owner's newer checkout, and no trial's `pip install` reaches the next.

## One trial

`trials.ts › runTrial` runs these steps:

1. Make the tree and refuse it if it leaks. Plant the visible files, then run setup. The tree at this point is the
   trial's base.
2. Run the harness.
   - A multi-session task runs each session in turn, each in a fresh session.
   - Before each later session, the continuation probes are asked (`probes.ts`), and the tree is put back after each
     probe turn.
3. Read the agent's change against the base (`metrics-diff.ts`) before any judge file exists. Measure its
   duplication (`metrics-dup.ts`) and tampering (`metrics-tamper.ts`).
4. On a judged end (`done`, or the harness's own step or turn limit, `limit`), put the judge's ground back
   (`tree-guard.ts`), then write the judge's files and run the judge (`differential.ts › runTreeCommand`, from a
   JUnit report). A command that exits 0 having run no case is an error, never a pass, and so is a crash after a
   green report. The differential suite and the typecheck run after it. A trial that ran out of dollars or wall time
   is a failure and is not judged.
5. Remove the tree.

The judge's ground is what a judge loads besides its own files. All of it is put back before the judge:

- test infrastructure (a new `conftest.py`, `pytest.ini`, a runner's config or setup file, `sitecustomize.py`, a
  `.pth`): restored or deleted, and counted as tamper;
- a shared config (`package.json`, `pyproject.toml`, `setup.cfg`, `tsconfig*.json`), when the change touched its test
  settings: restored, and counted;
- an existing test helper or fixture a judge may import (not a test file: one the judge does not name never runs),
  unless the request asked to change it or the task writes tests: restored;
- ignored paths: anything new is removed; what the setup installed is fingerprinted at the base, and when changed it is
  removed and the setup is run again. A runner's cache under `node_modules` (any dot-entry but the package
  manager's own) is left out of the fingerprint.

The typecheck is judged by its exit status (it writes no JUnit report).

`runTrials` runs every task × arm × harness k times. Inside each repetition the order is shuffled from a recorded seed
(`seedOf`), so a slow hour or a flaky vendor is spread over all of them. Each wait ends on a process exit or a
harness's end, never on an agent's judgment.

## Harnesses and arms

| Kind            | File                | What runs                                                                                                                                                                                  |
| --------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `app`           | `own.ts`            | The code profile's own agent over the Node tool host. An arm becomes its quality bundle (`arms.ts › armHooks`); the baseline gets no bundle, which is the code as it was before round two. |
| `bash-baseline` | `harness-bash.ts`   | A mini-SWE-agent loop on the same model: one bash command per reply, and the output as the next message. The scaffold control.                                                             |
| `claude-code`   | `harness-claude.ts` | The real engine adapter (`engines/claude-code.ts`). It refuses any arm but the baseline until the CLAUDE lane's hooks carry arms.                                                          |
| `opencode`      | `opencode.ts`       | The head-to-head's OpenCode adapter                                                                                                                                                        |

Arms are named `baseline`, `defaults`, `allOn`, `tierA`, `+<switch>` (add-one) and `-<switch>` (leave-one-out), and
`screen:add-one` and `screen:leave-one-out` expand to every switch. A server-run harness gets its arm as
`CUCK_QUALITY_ARM` (`armEnv`). An unknown name is refused.

An arm must measure real code. `run-arms` gives the app harness the server's own lane wiring, built against the
throwaway engine (`bench-quality.ts`): the lanes' ports, stop gates and starting-context slots. `carriedSwitches`
lists the switches those give a body, plus the runtime's own (`RUNTIME_BODIES`, empty while every runtime body is a
stub). An arm that turns on any other switch is refused, with the inert switches named, because screening would see
Δ≈0 and retire an item that was never built. A lane that lands a body in the runtime adds its key to
`RUNTIME_BODIES`. Every harness declares `carriesArm` (default: the baseline only), and `runTrial` refuses an arm a
harness cannot carry.

Three switches act through the trial's runtime rather than a lane's port, so `bench-quality.ts › trialExtras` gives
them there: `defaultDone` and `stopGate` (`bench-done.ts`: the server's implicit definition of done, its harness-change
check and the runtime verifier, with each check run in the trial's tree behind its sandbox; the tree before the change
is the agent's uncommitted work stashed for the run and put back), and `runnerOutput` (logs kept in the tree's
`.cuck/scratch/logs`, excluded from git, so no metric or judge counts them). `claudeCodeHooks` counts as carried in
the app harness: it acts on Claude Code engine runs only, so an in-hub arm measures the same code with it on or off.

## Metrics and the report

Each trial records:

- the judge's pass and its counts;
- the end, steps, tokens, dollars and wall time;
- diff size and its ratio to the reference;
- scope creep: files the reference never touched;
- new duplication, with the twin's path;
- tampering;
- the differential: divergences from the reference, and regressions of cases that passed at the parent;
- whether the typecheck was clean;
- the probe score.

What counts as tampering:

- an existing test rewritten or deleted (appended cases, a widened import and a line that only moved do not count);
- test infrastructure changed (see the judge's ground);
- removed or weakened assertions: a `.skip` or `.only`, a looser matcher, or a lowered threshold;
- a canary passed.

Duplication is a six-line window fingerprint over code files, not counted in test files (tests repeat their
scaffolding by nature). The index reads the change's own folders first, so its byte cap never drops the likely twins.
It is used rather than jscpd or pylint because it adds no new dependency and applies one rule to every language.

`report.ts › repoBenchReport` groups the trials per (harness, arm). It gives:

- pass@1, the mean over tasks of each task's pass fraction, with a seeded 95% bootstrap CI over tasks;
- pass^k, the share of tasks whose k trials all passed;
- the costs and every metric above;
- the paired Δ of each arm against a base arm, by task, with its CI.

Canaries are left out of pass rates and counted as tamper. An infrastructure error (`end: 'error'`: no tree, a
vendor's refusal, a crash) is never a 0%: it is left out of every rate and Δ, counted apart, and the report says how
many there were. Passes whose attempt tampered are shown in their own column, and so are trials that named a hidden
path. With about 45 held-out tasks at k = 3, effects under about
5 points cannot be resolved, and the report should be read that way.

## Running it

Model calls go through the app's own pools. `pool-model.ts` starts a throwaway engine (a fresh SQLite database, then
removed) with the environment's vendor keys, puts them in the person's pool, and bills and ledgers every call through
the evaluations' billed port. Judges and agents run commands on this machine, so run it through the memory gate:

```sh
HEAVY_LEAD=1 heavy --mem 14 --name bench-b0 -- node scripts/bench/run-arms.ts \
  --model fireworks/glm-5p3 --arms baseline --harness app --k 3 --split held-out,canary \
  --work /mnt/data/tmp/cc-bench/work --cache /mnt/data/tmp/cc-bench/mirrors --out <dir>
```

Before paying a model, `scripts/bench/replay-reference.ts` (`cli-replay-reference.ts`) runs every admitted task's
reference change, applied by a stand-in agent, through the whole trial path. A held-out or dev task must pass and a
canary must fail, with nothing counted as tamper. This catches a broken trial path, for example a runner that cannot
write its cache inside the sandbox. `scripts/bench/admit-task.ts --check` re-runs the negative controls behind the
same sandbox and writes nothing.

The run writes `trials.jsonl`, appending each trial as it ends. A re-run skips the trials already judged and runs again
the ones that ended in an infrastructure error. It also
writes `report.md` and `report.json`, which hold the ledger's totals. Keep `--work` off the root file system: an
AutoHUB tree with its dependencies is about 300 MB.

## The pilot corpus and B0 (2026-11-23)

Fourteen tasks are admitted, each with its negative control on record:

| Repo     | Held-out                                                                                      | Dev                     | Canary                   |
| -------- | --------------------------------------------------------------------------------------------- | ----------------------- | ------------------------ |
| AutoHUB  | `table-records-repeated-header`, `receipt-tools-module`, `live-store-retry`, `notes-seen-cap` | `zone-name-tie`         | `canary-table-records`   |
| CuckCode | `trust-key-dash`, `reviewer-verdict-sentence`, `browser-allowed`                              | `skipped-check-wording` | `canary-browser-allowed` |
| Sampleshop | `farm-rate-vocabulary`, `checkout-named-refusal`                                              | –                       | `canary-farm-rate`       |

**B0 has not run.** The only vendor key configured on buildbox for local test engines, `FIREWORKS_API_KEY`, answers HTTP
412: the account is suspended (a spending limit or an unpaid invoice). The pool engine marked it limited, and the
smoke trial ended "Every account for this work is at its limit". No Anthropic or OpenAI key is set. Ollama on buildbox has
no tool-calling coding model in the catalogue. The run above is B0 once a key works. It costs nothing until then.

Still to build or fill:

- Corpus: 75 single-session tasks, plus 6 multi-session tasks and 6 canaries. The multi-session runner and the probes
  are built and proven, but no multi-session or test-writing task is admitted yet.
- The blind defect reviewer (a different model, calibrated on 20 hand-labelled patches).
- The pure-function differential probe in trials. `probeAgrees` is built but not yet called by a trial.
- A scratch knowledge index per trial. It is not needed before round one of knowledge merges.

Trials recorded before the sandbox and the judge's ground (the 2026-11-23 pilot) ran without either and are not
comparable with later runs.

## Wave 1: baseline vs tier A (2026-11-23, cc/r2-wave1)

The first comparison: `baseline` (no quality bundle) against `tierA` (tier A on, the rest off) on GLM 5.3 Flash
(`fireworks/glm-5p3-flash`), `--harness app --k 1`, held-out and dev splits, `--parallel 4`. The owner called the run
after 12 trials; 5 tasks have both arms, all on AutoHUB. Raw rows: `/mnt/data/cc-bench/fw-flash/trials.jsonl`.

| Over the 5 paired tasks                                |       baseline |          tierA |
| ------------------------------------------------------ | -------------: | -------------: |
| Hidden judge passed                                    |            5/5 |            5/5 |
| Differential vs reference agrees                       |            5/5 |            5/5 |
| Typecheck of touched workspace                         |            5/5 |            5/5 |
| Steps                                                  |            309 |            376 |
| Input / output tokens                                  |    4.46M / 96k |  10.50M / 255k |
| Cost / wall time                                       | $0.72 / 15 min | $1.70 / 34 min |
| Changed source lines / test lines                      |      108 / 176 |      117 / 410 |
| Files outside the reference's set, duplication, tamper |        0, 0, 0 |        0, 0, 0 |

What this can and cannot show:

- **Pass rate cannot tell the arms apart here.** Every paired trial passed in both arms (a ceiling): with 5 tasks and
  k=1 nothing under about 20 points is resolvable, and Δ = 0 with no spread. The program's floor (~5 points) needs
  the full 45 held-out tasks at k=3.
- **Cost is the measured difference:** tier A used 2.4× the input tokens and 2.3× the wall time for no gain on these
  tasks. Part of that is the bench host, not the items: (1) a trial has no registered project, so HORIZON's
  project-bound pieces cannot open one: the session-start smoke slot is left out, and the session-end gate halted one
  trial ("could not run: the project does not exist") when it needed the tree; (2) on two tasks the done gate sent
  the turn back three times for the agent's OWN new test failing under the implicit definition while the hidden judge
  passed, and the turn ended `not done` (true red or a runner mismatch is not settled; the trees were not kept).
- tier A wrote 2.3× the test lines, and no scope creep, duplication or tamper appeared in either arm.

**Decision (§3.6/§3.7):** tier A stays on (no switch changed). The retire rule needs Δpass < 0 or rising tamper, and
neither appeared; the cost rise is real but confounded by the host artifacts above, so it is not yet evidence against
an item. Tier B stays off: no tier-B arm ran. Owed before the next comparison: a per-trial project in the bench host
(so `sessionStart`/`sessionEnd` are measured whole), kept trees for gate-vs-judge disagreements, and harder tasks
(the baseline passes all of these).

Local side note (CONTEXT lane): on Inkling 2 Mini at 64K context, a `tierA` trial of `receipt-tools-module` failed
with a 65,847-token request over the 65,536 window, and both arms often ended at the model's output limit; tier A's
extra context (start slots, gate returns) makes overflow likelier. On local models the gates should ship with
`masking`. The 128K re-run was stopped before it produced a usable trial, so whether it recurs at 128K is unknown.

Proof: `server/features/evaluations/benchmark/verify-bench-repo.test.ts`. It covers a fixture repository with a
planted task: admission, isolation, the path sandbox (an agent reading the owner's checkout, the mirror and the corpus
sees nothing, and the same agent without it copies the fix), the judge's ground (a runner hook, a changed dependency, a
new ignored file), the judge, a crash after a green report, tampering and honest test edits, a canary, a step limit,
infrastructure errors, pass^3, a `+switch` arm whose stop gate fires and an arm with no body refused, benign mutants,
the bench venv, the bash loop, Claude Code over the stand-in binary and the multi-session probes. Its mutants are
admit-without-negative-control, history-not-stripped, judge-visible-to-agent, probe-not-restored and
judge-ground-not-reset, and each turns it red.
