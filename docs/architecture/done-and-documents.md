# The definition of done, its verifier, and project documents

Three W3 lines (lane cc30) that make long work hold together: a project declares how work is checked and a separate
verifier decides when a task is done (A2b.3), mutation testing proves the tests a task added (A2b.4), and each
project keeps documents that let the next session pick up where the last one stopped (A2b.2). Design:
DESIGN § Long-horizon › Additions 2–3, § Harness ideas 2, 3 and 6, § The supervisor and
§ Project initialization. The shapes are cc27's (`packages/agent-runtime/src/contract/done.ts`).

## The verifier (`packages/agent-runtime/src/verifier/`)

| File          | Holds                                                                                                                                           |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `types.ts`    | The ports a host passes: `DoneCommandPort` (runs a command on the task's tree), `VerifierWorkspace`, `PreviewProbe`, the definition, invariants |
| `checks.ts`   | One check: tests, build, preview, command (its `expectExit`), invariants (the registry's accepted rules over the changed files)                 |
| `mutants.ts`  | The mutation operators (comparisons, equality, arithmetic, logic, booleans, numbers), never in a comment or an import; deterministic, spread    |
| `mutation.ts` | Runs the task's new test files against each mutant; a file that catches none "proves nothing"                                                   |
| `verifier.ts` | `createDoneVerifier`, the gate `closeTask`, `harnessVerifier` (A2.29's harness slot) and `doneStopVerdict` (the `Stop` hook, A5.2's contract)   |

The rules, each of them proven by `node scripts/verify/done.ts`:

- **Done only when every required check passes.** A check that could not run is `skipped` or `error`, never
  `passed`. A failing one returns the task to the agent with the report and one line per reason ("done command
  "lint" failed: …"); a reported (not required) check never blocks.
- **The definition is read again at every check**, so a person's change while a task runs applies at the next one;
  the report names the version (`definitionVersion`).
- **Mutation testing** runs when the definition asks for it and the task added tests. The new tests must pass on the
  unmutated code first; each mutant is read back from the tree before the tests run; the original is written back
  and read back after each. A test file that catches no mutant blocks done. Planting nothing while there is changed
  code and new tests also blocks ("no mutant could be planted"): a broken mutator cannot pass a task. A surviving
  mutant is listed (it may be an equivalent one) and does not block on its own.
- No definition at all agrees and says so in the known unknowns (`requireDefinition` makes it refuse).

## On the server

- **`server/features/done-definitions/`**: the stored definition (every save a version; `conflict` on a stale
  `baseVersion`), `/init`'s draft (`proposal.ts`: proven commands only, every one required, mutation on; an unproven
  one is listed with why), the verdicts per task, and the routes (`getCodeDoneDefinition`, `updateCodeDoneDefinition`,
  `proposeCodeDoneDefinition`, `accept`/`dropCodeDoneProposal`). Reads: the project's visibility; writes: `openForCode(…, 'work')`. `runner.ts` runs every command, the mutants' test runs included,
  through the test-job service (`server/features/test-runs`: a snapshot, placed, cached by tree and command);
  `verifier.ts` builds the project verifier a session's host uses and records each verdict.
- **`server/features/memory/documents/`**: the brief, plan, decision log and handoff, every write a version (an agent
  write signs its session; a person's edit names its base version). Who reaches which project's documents is the
  memory visibility filter (`scopeVisibility` over the caller's project anchors), compiled once and applied in every
  query's WHERE, the counts included, so a hidden project is absent rather than filtered after the fact.
  `session.ts`: `sessionEnded` writes the handoff unless the agent wrote one that session; `startContext` is the next
  session's opening context (wrapped as data, not instructions); `sessionStartHook` is the same as a `SessionStart`
  hook. `tools.ts`: `read_project_document`, `update_project_document` (folder `memory`).

<!-- feature: code -->

## In the Code tab

Two lazy side-bar tabs (`src/features/code/panels/{done,documents}/`): **Done** (the checks with their required box,
mutation testing on or off, `/init`'s draft to accept or drop, the latest verdicts with "proves nothing") and
**Documents** (each document's version, author and text, edited into a new version). Four states each, proven at
desktop and phone width by `tests/browser/done/done-panels.test.tsx`.

<!-- /feature -->

## In a live session

The server's session hosting (`server/features/sessions/hosting.ts`, `./wiring.ts`) offers `documentToolSet` among
the server's tool sets (`server/features/tools/index.ts` › `serverToolSets`), opens each turn on `startContext` (a
`handoff` context section) and calls `sessionEnded` when a turn finishes (after the reply has ended, so it never delays
it). Proof: `node scripts/verify/sessions.ts --only wiring` (checks 5a, with mutants for the handoff and the opening
context).

**Not wired yet:** the verifier (`harnessVerifier`, or `closeTask` at `finish_task`). It runs its checks through a
`TestJobService`, and the hub builds none for sessions until A2.29's TESTS port is wired.

## Verified or unverified (HW.14)

Every `known_unknowns` part says whether the task's success is backed by evidence (`verification`:
`packages/agent-runtime/src/done/index.ts › verificationOf`). It is **verified** by a test when the verifier ran at
least one check and all of them passed, or **from a second machine** when `finish_task` names `servedOn` (where the
result runs) and `checkedFrom` (a different machine), and the turn ran a successful network check from there
(`done/probes.ts`: a `curl`, `wget`, `nc`, `ping`, `ssh` or `/dev/tcp` command through `run_command` or a machine
tool, exit 0). Anything else is **unverified**, with the reason, and `finish_task` answers the model so. A task that
ends without `finish_task` can only be verified by a test. The Code tab's plan panel shows the badge; a test run that
passed since turns "Unverified" into "Verified by a test run since". Proof:
`tests/unit/agent-runtime/planning/task-verification.test.ts` and `tests/unit/features/code/plan-knowledge.test.ts`.
