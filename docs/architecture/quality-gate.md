# The verification gate (round two, A5.44)

Lane GATE of [the quality program](quality-program.md): "done" is a verdict, not a claim. Two gates, each behind its
switch, and an implicit definition of done for projects that never wrote one. All three are Tier A (on by default);
the end-task benchmark can switch any of them back off.

## The syntax gate (`syntaxGate`)

`packages/agent-runtime/src/tools/files/syntax-gate.ts`, asked before `write_file` and `edit_file` run. It builds the
text the file WOULD have (the write's content; the edit applied to the file as it is now) and parses it. An edit whose
result does not parse is refused under `quality.syntax`, and the model is told the error with ±5 lines of the result
around it and a caret. Nothing is written.

| Parser     | Files                                   | Where                                                                    |
| ---------- | --------------------------------------- | ------------------------------------------------------------------------ |
| TypeScript | `.ts .tsx .mts .cts .js .jsx .mjs .cjs` | the runtime: `createSourceFile` and its `parseDiagnostics` (syntax only) |
| JSON       | `.json .jsonc`                          | the runtime: comments and trailing commas only where a file allows them  |
| Python     | `.py .pyi`                              | the server (`server/features/quality/lanes/gate.ts`): the newest `ast`   |

These rules keep the gate out of the way of real work:

- **Only an edit that breaks a file is refused.** A file that already did not parse is never held, because the model
  may be fixing it one edit at a time.
- **An edit the gate cannot reproduce is let through.** This covers no match, an ambiguous match and a binary file.
  The edit tool itself answers those. A file longer than one read is read on in pages and gated like any other, up to
  4 MB.
- **Only files that are JSON by their name.** An extensionless `.prettierrc`, `.eslintrc` or `.babelrc` may be YAML
  and is left alone. Comments and trailing commas are accepted where the tool reading the file accepts them:
  tsconfig, jsconfig, VS Code, dev containers, `.jsonc`, Biome, cspell, Deno, TypeDoc, Turborepo.
- **Python is judged by the newest interpreter on the machine** (python3.14 down to 3.10, then python3: buildbox's
  python3 is 3.9, which cannot parse `match`). An interpreter older than 3.12 that refuses text using newer syntax
  (`match`, `except*`, `type X = …`, PEP 695 generics, nested f-strings) answers "cannot tell". Every refusal names
  the version that judged it.
- **A refusal says how to make a two-part change**: both halves in one edit (a larger `old_string`), or `write_file`
  with the whole text, so opening a block in one edit and closing it in the next is never a dead end.
- **A check that cannot run never refuses.** That covers a file no parser covers, no `typescript` package, no Python
  and a timeout. TypeScript is an optional import, so a runtime built for a browser never pulls in the compiler.
- **The advisory diagnostics after an edit stay** (`packages/agent-runtime/src/tools/lsp/after-edit.ts`). They see types, and the gate sees only
  syntax. They now list errors before warnings, so past the 30-line cap a warning never hides an error.

## The done gate (`stopGate`)

`packages/agent-runtime/src/done/gate.ts`. When a turn that changed files ends, the gate judges the change:

1. through the host's **close gate**, when the host marked its harness verifier with `withCloseGate`. The server
   marks it while `stopGate` is on (`server/features/sessions/session-verifier.ts`). This is the definition of done's
   `closeTask`: its required checks and its mutation testing;
2. otherwise through the runtime's own report (`done/turn-end.ts › verifierReport`): the host's report, or the tests
   the turn ran, with the project's invariants over the changed files.

Only a check that **ran and is red** sends the turn back (`returned`), with what failed, the definition's version and
"sent back n of 3". Mutation testing's verdict on the new tests counts as red. The verifier sorts its own reasons as
it finds them (`DoneVerdict.red` / `unrun`, `packages/agent-runtime/src/verifier/verifier.ts`), so the gate never
reads them back from their text. A required check that **could not run** is `unverified`: a runner error, a timeout,
a skipped check, or a run that could not start at all (exit 127, "command not found", "No module named pytest",
vitest's "No test files found": `server/features/done-definitions/runner.ts › couldNotStart`). It never sends the
model back, because the model cannot fix the runner. The turn ends, and its known unknowns say what did not run.

**A red that was already there is not the change's.** A required command check that is red is run again on the tree
as it was before the task's change (`DoneCommandPort.runBefore`). The server builds that tree
(`server/features/lanes/snapshot-trees.ts › treeBefore`): the tree as it is, with each changed file put back as it was
at the base (the session's first checkpoint, else the lane's fork point, else HEAD). Red there too, with no failure
the earlier run did not have (type errors without their positions, test names: `failureLines`), the check is
`skipped` with "already red before this change", so the task is never pushed to fix what it did not break. A new
failure in the same check is still red. A check naming a file the change added is never judged this way.

**A harness change is red.** A task could turn its checks green by changing them: a `typecheck` script set to
`exit 0`, a tsconfig that excludes the broken file, a narrower vitest `include`, a red test deleted or renamed away.
`server/features/done-definitions/harness-change.ts` compares each with the tree before the change and makes it red
("put it back; if the task really needs it, propose it to the person"). Its scope: package.json's existing test
scripts and runner sections (dependencies and new scripts are free), tsconfig's `include`/`exclude`/`files`/
`references`/`extends` and strictness, a runner's own config file, pytest and mypy sections, a test file that is
gone.

A red turn is not always sent back. It **ends at once as not done**, never as done, when the model:

- stopped to ask the person (its last line is a question): the question reaches the person, and nobody pushes the
  model past an instruction to check in first;
- said why a check cannot pass (a line `Cannot pass: <why>`): the turn ends with that reason beside the red check,
  instead of running the same checks again up to the cap.

The sent-back message says both. Past `MAX_QUALITY_RETURNS` the gate itself ends the turn `interrupted` with
`not done: <check>`. It is never `done`.

**Nothing is verified twice for the same tree.** The gate and `finish_task` share the session's last judgement while
the changed files have the same etags and no tool step ran since (`done/judged.ts`, kept per harness verifier). When
the gate passes a turn, the known unknowns read the gate's report instead of verifying the same change again.

**`finish_task`** asks the same question whenever the harness verifier carries a close gate. It judges the turn's own
changed files (`TurnView`, which the loop hands every tool), so a person's own uncommitted edits in a project folder
are never judged as the agent's; only a turn that changed nothing itself falls back to `git status`. A red change
answers as the call's result ("Not finished: …"), so nothing is reported finished. Its red answers count against the
same 3 returns as the gate's, and the third says it was the last. Without a close gate it reports as before.

## The implicit definition of done (`defaultDone`)

`server/features/done-definitions/default.ts`, used by the session verifier when the project has no accepted
definition. It is built per check from what the task changed, is never stored, has version 0, and every check in it is
required.

- **Typecheck** each touched workspace once. That is the nearest package.json up the tree with a `typecheck` script,
  run with the tree's package manager. With no such script anywhere up the tree, the nearest non-solution tsconfig.json
  is checked with `tsc --noEmit -p`. Python is typechecked with mypy only when the project configures mypy.
- **Tests** of the changed files, selected as `run_tests` selects them: relative imports (`test-runs/selection.ts`)
  plus the changed test files. They run with the project's own test command, else the runner the package names
  (vitest, jest, mocha, ava, `bun test`), else `node --test` for a test file that imports `node:test`. A test no
  runner is known for is listed, never given a guessed command. Browser tests (Playwright, an `e2e/` folder) are left
  to the late gate. Python: the changed test files and the changed modules' `test_<module>.py`, run with pytest
  through the project's own interpreter (its `.venv`, `uv run`, `poetry run`) before the machine's `python3`.
- A `tsc` fallback runs only where the project has TypeScript (a dependency, or installed).

It claims nothing beyond what it ran. The report's skipped list (and so the known unknowns) carries its limits, each
file no typecheck reaches, and "no test reaches the changed files" when none does.

## Where the checks run

A hub's background test job runs on a snapshot of the task's tree, a checkout under the worktrees folder. Its tool
host is rooted AT the snapshot (`server/features/lanes/tool-ports.ts › projectExecutor`): a host rooted at the project
folder refused every run as `outside_root`, which made every implicit check `error`, so the gate never fired on the
hub. A checkout has no installed dependencies, so the source tree's `node_modules` folders (each package's, up to
three levels down) and its `.venv` are lent as symlinks for the run and removed after it.

## Switches off

Every switch off is the code as before round two:

- `syntaxGate` off: the gate is never asked.
- `stopGate` off: the gate is never asked, the verifier is not marked, and `finish_task` only reports.
- `defaultDone` off: a project with no definition gets no verifier, and keeps the runtime's own report.

## Proof

- `tests/node/quality/verify-quality-gate.test.ts` runs over a real Node tool host and the real TypeScript parser. Its
  mutants are `syntax-allows-broken`, `gate-reports-only`, `cap-reads-as-done`, `stop-loop-unbounded` and a
  reworded close gate; it also runs the real `createDoneVerifier` and `closeTask` behind the close gate (red,
  could-not-run, already red before, new red in an old red check).
- `server/features/done-definitions/default.test.ts` covers the definition, the wiring under the switches, and the
  real test-job service end to end: a planted red typecheck is returned, green is done, an old red is unverified, a
  new red beside an old one is returned, and a harness change is red.
- `server/features/done-definitions/harness-change.test.ts` and `server/features/quality/lanes/gate.test.ts` cover
  harness changes, output reading and the Python version rule.
