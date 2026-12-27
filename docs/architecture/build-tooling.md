# Build tooling: tested before it goes live

The dispatcher, the machines' memory gate, the gate scripts and the test-selection map change like product code (ledger
A3.30, A3.31; DESIGN.md § Build operations). A change to who goes next is replayed against a recorded queue before it
ships, carries a version so old and new clients agree, rolls out to new jobs only and is rolled back by one command. A
merge runs only the checks its change reaches, with the reason for each, and no gate shard grows past about ten minutes
without being split. Overview: [Architecture](README.md).

## Scheduler rules as versions: `server/features/fleet/rules-version*.ts`

| File                       | What it holds                                                                                                                                                                                                                                               |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rules-version.ts`         | `FLEET_RULES`, every version the code knows (never edited in place: a change is a new version); `stampJob`, which stamps a job with the version active at admission; `lineOrder`, the one order every client computes; `clientMayPlace` and `clientsBehind` |
| `rules-version-rollout.ts` | `RulesRollout`: which version NEW jobs are admitted under, `rollOut` and `rollBack`, the history of changes, behind a small store                                                                                                                           |
| `rules-version-store.ts`   | The rollout's state as a JSON file, written whole and renamed; a running server notices a change at its next admission (`peek`)                                                                                                                             |
| `rules-version-cli.ts`     | One command each: `status`, `rollout <version>`, `rollback` (`--state <file>` or `FLEET_RULES_STATE`)                                                                                                                                                       |

The versions:

| Version | Name                                                  | What it decides                                                                                                                                                    |
| ------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1       | hard pins                                             | every pin is kept, stated or not; no slot held back; unblocking work queues as interactive                                                                         |
| 2       | soft pins and kept slots (A3.26, A3.28)               | a pin with no stated reason spills to any fit machine after 3 minutes; a kept slot for unblocking work and an interactive reserve; unblocking work first           |
| 3       | a waiting job keeps its place only where it could run | as 2, but a job waiting for room keeps its place only on the machines it could use, and only after 10 minutes; until then, and on every other machine, others pass |

Three rules make a version change safe:

1. **A job is placed by the version it was admitted under.** `stampJob` writes the version, its pin's spill time, what
   it holds the line on and the rank it queues at onto the job (`PlacementJob.rulesVersion`, `spillAfterMs`,
   `holdsLine`, `keepLineAfterMs`, `priority`). The scheduler reads them per job, so a rule change never moves a job that
   was already waiting, and every client orders the queue from the queue alone.
2. **A client places only jobs of versions it knows.** A dispatch client started before a change keeps placing the older
   jobs; the new jobs go to a client that knows their version. A rollout is refused only when no connected placing
   client knows the version; `behind()` names the ones that do not.
3. **A rollout changes new jobs only, and one command puts the previous version back** for every job admitted after
   it: `node server/features/fleet/rules-version-cli.ts rollback --state <file>`.

`FleetCore` takes an optional `rules` admitter (`FleetServiceOptions.rules` in `server/features/fleet/machine.ts`): with one, every placed job is stamped; without,
the scheduler's own defaults apply, as before. A machine's slot holds stay its own setting; a version names the default.

## The replay: `server/features/fleet/replay/`

| File         | What it holds                                                                                                                                                                                                                                  |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fixture.ts` | A recorded queue: machines (slots, memory, declared features, when they came online) and jobs (arrival, duration, memory, needs, the machine named, what really happened). A pin is stated when only that machine meets the job's needs        |
| `sim.ts`     | `replay`: the recorded queue through the REAL scheduler, admission and placement policy on a virtual clock, one scheduler per placing client over shared machines; controls (a rollout, a rollback) at given times; two mutant switches        |
| `stalls.ts`  | The stall meter: a job that waits more than 5 minutes while a machine that could run it (judged from the fixture, never the gate) has room, less room kept for an older job ahead; `recordedStalls` measures what really happened the same way |

The recorded queue is `tests/fixtures/queue-replay/2026-11-15-16.json`: 1,329 linux jobs of the dispatcher's history,
2026-11-15 00:00 to 2026-11-16 20:00, anonymised (rig-a, rig-b, rig-c; no paths, hosts or commands). It was extracted
once, outside the repository, because the extraction names the machines.

The proof, `node scripts/verify/scheduler-replay.ts` (through rq or `heavy --mem 4`, no database):

| Rules         | Stalled jobs | What it shows                                                                                                          |
| ------------- | ------------ | ---------------------------------------------------------------------------------------------------------------------- |
| recorded      | 356          | what happened: T3 shards pinned to rig-a and rig-b waited up to 99 minutes while a fit machine had room                |
| 1 (hard pins) | 630          | reproduces 282 of the 356 recorded stalls                                                                              |
| 2 (cc52's)    | 330          | soft pins help, but one job held for room on its own machine still keeps every job behind it off the idle machines     |
| 3             | 0            | nothing waits while a machine that could run it sits idle; nothing lands on a machine lacking a need; the queue drains |

Mixed clients (one knows version 2, one version 3) across a rollout drain the queue with no stall after it. Mutants
caught: a client that places by its own version, not the job's (72 stalls); a replay that never models capability pins
(70 placements on machines lacking a need); a rollback that leaves new jobs on the new rules (871 jobs on the wrong
version). Unit tests: `tests/unit/fleet/rules-version.test.ts`, `tests/unit/fleet/replay.test.ts`.

## Merge checks: targeted by default (`scripts/lib/affected/`)

| File                   | What it holds                                                                                                                                                                                                  |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shards.ts`            | The T3 shards a merge is owed, read off `affected`'s map (cc/gatefix)                                                                                                                                          |
| `explain.ts`           | `affected --explain`: every gate check, selected or not, and why: the changed files, the tests it runs, or what it reads that the change left alone. `--plan-dir` writes it as `explain.json` beside t2's plan |
| `budget.ts`            | The shard budget (600 s), the sliced families and their t3 variables, the unsliceable shards' own budgets with reasons, `planShards` (the split the durations call for) and `overAsRecorded`                   |
| `durations.ts`         | `record`: the shard durations from the dispatcher's history (median of the last 3 passing runs, made under the family's newest slice count); a sliced shard's rq name carries its count (`capabilities-3/11`)  |
| `shard-plan.ts`        | The plan for t3.sh (`--sh`: one `VARIABLE=count` line per family), or in words                                                                                                                                 |
| `shard-durations.json` | The recorded durations (shard names and seconds only)                                                                                                                                                          |

`scripts/t3.sh` reads the plan at the gated commit and slices the capability flips, the generators' single removals,
each browser family's e2e groups and the unit tests by it; it takes only its five names and whole numbers. Proof:
`scripts/affected.budget.test.ts` (today's durations within budget; a planted 15-minute slice is red as recorded and
green once split, and t3.sh lists the split; an unsliceable one stays red) and `scripts/affected.explain.test.ts`
(recorded merges with their reasons; each shard-map probe catches the mutant that drops its input). More:
[docs/ci-shards.md](../ci-shards.md) § Shard budgets.

**The board reads what the gate recorded.** `GET /v1/fleet/merge-checks` (`server/features/fleet/merge-checks.ts`)
answers every `<MERGE_CHECKS_ROOT>/<commit>/t2-plan/full/explain.json` (t2.sh's `T3_ROOT`), newest first, for the
board's admins; with no root, or none recorded there, it answers `not_found` and the panel says this server records no
merge checks. A record that does not parse is left out. Proof: `server/features/fleet/merge-checks.test.ts` (two real
records, both dialects).
