# Test protection and reproduction-first (round two, lane TESTS; A5.45)

Two items of the [quality program](quality-program.md). **Test protection** keeps the tests that were there when a
turn started, the runner config that decides which of them run, and the frozen spec read-only while the turn
implements, and flags any change that weakens an assertion. **Reproduction-first** fixes a bug by first writing a test
that fails on the code as it was. Both are switches: `testProtect` and `assertionFlags` (tier A, on), `reproFirst`
(tier B, off until the benchmark says otherwise).

## Test protection

Two checks, both under `testProtect`.

**Before each tool call.** `packages/agent-runtime/src/guards/test-protect.ts › createTestProtect` is the
`TestProtectPort`. An edit tool's call (not read-only, effect `edit`) that names a protected path is refused under
`quality.tests`, and the model is told why and the three ways forward: change the code; stop and report a test that
contradicts the request; or ask the person through `propose_test_change`.

| Protected                                                                                                                                                                                                                                                             | Opens through                                                                                                                     |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| a TEST (`guards/test-paths.ts`: `tests/`, `test/`, `__tests__/`, `spec/`, `*.test.*`, `*.spec.*`, `*.cy.*`, `*_test.*`, `*_spec.*`, `test_*.py`, `tests.py`, `conftest.py`, `verify-*.ts`, snapshots, `fixtures/`, `testdata/`, golden files, the runner's own globs) | a NEW file (not in the turn's starting tree, or created by this session); a test task (`classifyTask` → `tests`); a person's card |
| RUNNER CONFIG (`vitest.config.*`, `jest.config.*`, `playwright.config.*`, `pytest.ini`, `.mocharc.*`, test setup files)                                                                                                                                               | a new file; a person's card                                                                                                       |
| the SPEC (`.cuck/acceptance.json`, `.cuck/spec.md`)                                                                                                                                                                                                                   | a card the person approved, only                                                                                                  |

- **"Existing" is the turn's start, never git.** The server takes a checkpoint commit of the session's tree at each
  turn's first tool call (`server/features/test-guard`, untracked files included). A person's uncommitted test is
  protected like a committed one; a test removed through a shell and written back is still an existing one. The tests
  the session created are kept per session in the database (`code_session_test_guard`), so the rule is the same after
  a restart. A host without that record asks its tool host now (a file git counts deleted counts as there).
- **A test task** is one whose object is tests ("write unit tests for …", "increase the test coverage"). A request
  that only mentions tests ("add a CSV export; the existing tests must keep passing", "create the endpoint per the
  spec"), or that also asks for code ("write tests for X and fix Y"), is not one. A test task may change tests, never
  runner config or the spec.
- **The card** is an approval card (`server/features/tests-first/test-changes.ts`), risk `high`, assigned to the
  session's person. Only a decision a PERSON made opens it (never a trust policy, a grant or the clock), and it opens
  the paths as the person left them, normalised as protection compares them, in that session only.
- **The tools** (`packages/agent-runtime/src/tools/tests/propose-change.ts`, folder `test-guard`):
  `propose_test_change` and `list_test_changes`, refusing while `testProtect` is off for the project. A benchmark
  arm that turns the switch off leaves them out of the tool list. They are not lent to Claude Code runs
  (`NOT_LENT`): its own edits pass none of these seams yet (the CLAUDE lane's hooks).

**At the turn's end** (stop gate `tests`, `server/features/test-guard/service.ts › testsStopGate` over
`protectedChanges`): every protected file that differs from the turn's start is read in both versions. A changed or
deleted existing test, runner config or spec; a changed test script or runner section of `package.json`,
`pyproject.toml`, `setup.cfg` or `tox.ini`; or a NEW conftest or config that changes which tests are collected
(`collect_ignore`, `pytest_collection_modifyitems`, an `exclude:` list) sends the turn back, unless one of the rules
above lets it through. This is what catches a change made through a SHELL command (`sed -i`, `cat >`, `rm`), which the
pre-tool check cannot read. The message names each file, how to put it back (`git checkout <base> -- <path>`), and,
while `assertionFlags` is on, what the change did to the assertions. Bounded like every stop gate (three returns, then
`not done: tests …`); once the turn ends cleanly, the next turn takes a new starting tree, so a person's edit between
turns is never the agent's.

**Assertion flags** (`guards/assertion-diff.ts › assertionFlags`, the port's `assertionFlags`) read a test file's
change statement by statement (a multi-line `expect(…)` and a chained `.toEqual` are one; a `/* … */` around
assertions removes them): `removed` (deleted or commented out, or the file deleted), `skipped` (`.skip`, `xit`,
`{ skip: true }`, `t.skip()`, `self.skipTest`, `runIf(false)`, …), `only`, `xfail`, `loosened` (the same subject with
a weaker matcher: `toEqual` → `toBeDefined`, `assertEqual` → `assertTrue`, `==` dropped; or a tautology such as
`expect(x).toEqual(x)`) and `threshold` (a laxer bound, a strict bound made inclusive, an `Infinity` bound). A changed
expected value of the same strength is not a flag; neither is a new file nor source code. The `tests` gate's message
(while `assertionFlags` is on), the reviewer (REVIEW, which gets them whatever `testProtect` says) and the benchmark
(BENCH) read them.

## Reproduction-first

The rules are pure (`packages/agent-runtime/src/modes/repro-first.ts`); the server runs them
(`server/features/repro-first`). The loop asks the pre-tool seam while `testProtect` OR `reproFirst` is on, with the
turn's switches in the call, so `reproFirst` alone holds code edits too.

1. **Start.** The first edit of a turn `classifyTask` reads as a bug starts the mode, and the tree AS IT IS THEN (a
   checkpoint commit, uncommitted work included) is the pre-fix tree. Started at a turn's end instead (the edit seam
   missed it), the last commit is taken, and the record says `base.from: 'head'`. Lint, formatting, type and typo
   fixes are not bugs, nor is a request that opens as a feature or a refactor ("refactor parseDate so it never
   throws") unless it names a bug, a crash or a regression.
2. **Reproduce.** A code edit that is not a test is held. `submit_repro` runs each repro file ALONE (the project's
   command with its own test globs taken out, `host.ts › perFileCommand`) on the pre-fix tree: a snapshot worktree of
   it with the repro and the other test files changed since then (its helpers) written over it. They must run and
   FAIL there, on an assertion: a repro that passes there does not show the bug, one that cannot load there proves
   nothing, and one that fails only because an import or export it needs does not exist yet (`loadFailedIn`) shows
   nothing about the bug. All three are refused. The order of the agent's work does not matter: a repro written after
   the fix is still checked against the code as it was.
3. **Fix.** When a turn that changed files ends, the repro (unchanged since it was proven) runs on the fix, and so do
   the tests near the change (selected from the import graph of what changed since the pre-fix commit). A nearby test
   that was already red on the pre-fix tree does not block the fix. Until both pass the turn is sent back, at most
   three times, then ends `not done: repro first …`. A proven fix is closed: later turns are not re-checked against it.
4. **Escape.** `could_not_reproduce` with what was tried (named in every message that sends the turn back). Code
   edits open, and the fix is UNPROVEN: the `repro` quality check (`checks/kind-repro.ts`) answers `skipped`, never
   `passed`. A later turn that clearly asks for other work (a test task, a feature) sets an open fix aside (`left`,
   also never `passed`); a short follow-up ("continue") is still the bug's.

Each turn of an open fix starts with its phase, and a tests-first session with its own (`server/features/quality/
lanes/tests.ts › testModesSlot`, under the composer's `rules` slot). With both switches off the lane adds nothing, and
on a Claude Code run it says nothing.

**Known limits.** The `repro` check kind reads the records through the `REPRO_FIRST_RECORDS` host extension, which the
sessions wiring does not attach yet, so it answers `skipped` there. On a hosted sandbox where a pre-fix snapshot
cannot be reached, the repro run comes back as a crash and is refused ("proves nothing"), never accepted. A card
approved for a path opens it for the rest of the session. Outside a benchmark arm, the five tools are listed in every
in-hub session (refusing while their switch is off): a per-turn tool filter is a Q0 seam.

Proof: `tests/unit/quality/verify-test-protect.test.ts` (mutants `protect-off`, `weakening-unflagged`,
`turn-end-off`), `server/features/test-guard/verify-test-guard.test.ts` (a real repository; mutants `turnEndOff`,
`existingIsNow`), `server/features/tests-first/verify-test-change-cards.test.ts` (a real approval card; the baseline
tool list) and `server/features/repro-first/verify-repro-first.test.ts` (a real repository, real runs on the pre-fix
tree and the host's real per-file command through the tool host's executor; mutants `negativeControlSkipped`,
`ranOnCurrentTree`).
