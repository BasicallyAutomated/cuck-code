# Quality hygiene (round two, lane HYGIENE, A5.49)

Five small checks that keep a long project's code from rotting one change at a time. Each sits behind its own
switch of [the quality program](quality-program.md), so the end-task benchmark can measure it against its off arm.
With a switch off, its code is never asked and every answer is exactly what it was before round two.

| Switch             | Tier    | What it does                                                                            | Where                                      |
| ------------------ | ------- | --------------------------------------------------------------------------------------- | ------------------------------------------ |
| `runnerOutput`     | A (on)  | long test and command output becomes a summary, `ERROR` lines, its head and tail, a log | the `tests` and `shell` tool folders       |
| `diffCap`          | B (off) | a turn leaving more than 400 changed lines is sent back to split into stacked steps     | `checks/kind-diff-size.ts`                 |
| `duplication`      | B (off) | an added block that repeats existing code is sent back, with the existing helper named  | `checks/{duplication,kind-duplication}.ts` |
| `propertyTests`    | B (off) | new pure logic without a property test is asked for one, once a turn                    | `checks/property-tests.ts`                 |
| `mutationFeedback` | B (off) | surviving mutants are fed back to the test writer with the line before and after        | `verifier/mutation.ts`                     |

Runtime paths are under `packages/agent-runtime/src/`; the server half is `server/features/quality/lanes/hygiene.ts`
(the property-tests stop gate) and `hygiene-ports.ts` (the runner-output port and the mutation-feedback loader).

## The turn's diff

`checks/diff-lines.ts › readTurnDiff` reads the change through the session's tool host. The change is the **tree
against the turn's start**, not the files the edit tools named:

- The start is the checkpoint the loop takes before a turn's first step, a commit of the whole working tree kept as
  `refs/cuck/checkpoints/<session>/<n>` (`turnStartRef` finds it by the label made from the turn's input). The checks
  diff the tree against it (`git.diff` with that `base`), add the untracked files `git.status` lists, and compare an
  untracked file that was already in the snapshot with its content there.
- So a file a shell command wrote (`cat > x`, `sed -i`, `cp`, a code generator) counts, a commit the agent made during
  the turn counts (committing is no way out of the cap), and work the person left uncommitted before the turn does
  not. The stop gates run on any turn that ran a tool successfully (`checks/turn-changed.ts`), not only on one whose
  edit tools named files.
- A host whose checkpoints are not git commits (the in-memory host), or a turn without a checkpoint, falls back to the
  files the edit tools changed against HEAD (`baseline: 'head'`), and the answers say "against the last commit". A
  repository with no commit yet is measured against the empty tree.
- A diff the host cut short (its output limit) is read again file by file, lockfiles left out, at most 200 files. When
  even that is cut, or HEAD moved since the start (a committed file may have been cut off), `complete` is false: the
  diff cap fails ("too large to read whole") and duplication answers `skipped`, never `passed`.
- Generated files never count (`isGeneratedFile`): lockfiles anywhere, top-level (or a package's top-level) `dist`,
  `build`, `out` and `coverage`, `node_modules`, snapshots, `docs/openapi.json`, `licenses/` at the root and a
  session's scratch, by path; a file named `*.generated.*`, `*.gen.*` or `*.min.*` only when its first lines carry a
  generator's header (`@generated`, `DO NOT EDIT`, …) or it is minified. A name alone, or a `build/` folder inside
  `src/`, is ordinary code.

No tool host or no repository: the check answers `skipped`, which passes its stop gate.

## The diff cap

`diffSizeVerdict` counts added plus removed lines per file and groups them by area (`packages/<p>`,
`<x>/features/<f>`, else the top folder). Over `DIFF_CAP_LINES` (400) the check fails, and the message names the
largest files and a split by area, and says how to split without losing work: finish one step with its proof, park the
rest as a patch in the scratch folder (`git diff <start> -- <files>`), put those files back as they were when the turn
started (`git checkout <start> -- <files>`, which keeps the person's earlier work in them), and name the patch as the
next step. Without a start snapshot it says the count may hold work from before the turn and never to revert or commit
work that is not the agent's. The runtime's bundle asks it as the `diff-size` stop gate, bounded like every stop gate
(3 returns, then `not done: diff-size: …`).

## Duplication

`findCopies` normalises each added line (comments dropped, whitespace collapsed; `#` is a comment only in languages
where it is one, so a TS private field `#cache = …` is code), skips the trivial ones (short lines, braces, imports),
and looks up every window of 5 consecutive significant added lines (at least 120 characters) by its most distinctive
line: an `fs.grep` whose pattern lets the whitespace run differently (`anchorPattern`), then a line-by-line comparison,
grown as far as both sides agree. The finding names both places and the twin's enclosing helper (`enclosingName`: a
function, a `const` arrow or function expression, a method, a Python `def`, a Rust `fn`, a Go `func`), so the agent is
told to call `parseRange` and not only that it pasted something. A helper is named only when the twin lies inside its
body (`bodyEnd`: by its braces, else by indentation); a twin after a function, or in no declaration, gets the neutral
"move that code into one helper". A twin made of lines the same turn added is not an existing helper and is not
reported; test and generated files are never the copy or the twin. Not caught: a copy with renamed identifiers, or one
shorter than a window. Bounded: at most 60 lookups and 10 findings a run.

## Property tests

`propertyTestsGate` is a stop gate the server's lane adds, asked after `duplication` and before `session-end`
(`STOP_GATE_ORDER`), so a session's handoff never describes work the gate then sends back. At a turn's end it reads the
turn's change like the checks above and looks for files that are pure logic (`isPureLogic`: a TS/JS/Python code file
that exports a function and has no I/O, process, clock, randomness, DOM or React hooks) with at least 5 significant
added lines. When the change adds no property test (`hasPropertyTest`: fast-check, Hypothesis, proptest, quickcheck),
the agent is asked for one, **once a turn**: the gate passes the next time, so an agent that says why a property test
does not fit is not sent round again.

## Mutation feedback

`runMutation` takes `MutationSettings.feedback`. With it on, every mutant that survived (no new test failed, no
timeout) becomes a line `path:line (operator): \`before\` → \`after\` passed every new test; add a test that fails on
this change`, and the survivors stop the task beside any test that proves nothing. The report itself is unchanged.

An **equivalent** mutant (a change no test can tell apart: a log text, an unreachable bound) would block every run, so
the agent may dismiss one by marking its line, or the line above it, with a comment `mutation-equivalent: <why>`. A
dismissed survivor no longer blocks; it is listed with its reason in the outcome's `dismissed`, where the benchmark
counts the dismissals, and the blocking message says how to dismiss.

The server turns it on through `withMutationFeedback(services, principal, load)`, a definition-of-done loader that
adds `feedback: true` under the project's `mutationFeedback` switch. **Still open (LEDGER A5.49):** the one-line
hook-up in `server/features/sessions/session-verifier.ts` (the GATE lane's file), at GATE's merge:
`const load = withMutationFeedback(services, principal, (projectId) => read(projectId));`. Until then the switch has
no effect on a live session.

## Runner output

A tool shapes its answer only when the host attached `RUNNER_OUTPUT` (`packages/agent-runtime/src/tools/tests/output.ts`)
and its `enabled` answers true for the session. The server's port (`runnerOutputPort`) reads the project's
`runnerOutput` switch at each call. The session's tests port carries it (`lanes/tool-ports.ts › sessionTestsPort`),
and the turn's wiring attaches it beside `TESTS` (`sessions/wiring.ts › sessionTestsWiring`).

- **`run_command`**: shaped only when its output is over 60 lines (or 6,000 characters) AND it is a runner's
  (`isRunnerCommand`: a test, build, typecheck or lint command at the start of any of its commands, after env
  assignments and wrappers such as `timeout` or `heavy … --`) or the command failed (a non-zero exit, a kill). A read
  the agent asked for that succeeded (`sed -n 1,200p`, `git diff`, `grep -rn`, `cat`) is never cut. The shaped answer
  is a `summary` (the command, how it ended, the line counts and how many ERROR lines), `errors` (up to 20 `ERROR
<reason>` lines, deduplicated; none for a command that exited 0), each stream's first 15 and last 30 lines with one
  line naming what was left out, and `log`.
- **`run_tests`, `get_test_job`**: a finished job with long output gains `summaryLine`, `errors` (none for a passed
  job) and `log`, and its `output` becomes its head and tail. A queued or running job is never shaped.
- **The log** holds the whole output (both streams, labelled) in the session's scratch,
  `<data folder>/scratch/<session>/logs/<name>-<time>-<n>.log`, removed with the session. The **server** writes it
  into the project folder on this hub's disk, never through the tool host, because keeping a log is not an edit the
  person should be asked about. The runtime then asks the session's OWN tool host for the file (`fs.stat`, a read):
  a session whose files are elsewhere (a worker's lease, a lane's tree) cannot see it, and a log that was not kept or
  cannot be seen leaves the output exactly as it was, never cut with no way to the rest.
- **`fastSample(files, fraction, seed)`** is the deterministic `--fast` sample: the same files for the same seed,
  spread over the list, at least one. It is exported for a runner wrapper; `run_tests` does not offer it yet, because
  a new input field would change the tool's schema in every arm.

ERROR lines come from patterns for vitest, jest, node:test, pytest, cargo and tsc; lines that only look like failures
("0 failed", "no errors") are skipped.

## Proof

`tests/unit/quality/verify-hygiene.test.ts` runs real turns over the in-memory tool host and its git (the fallback
measure): a 600-line change is sent back with its files and areas and ends not done, 300 lines pass; a lockfile and a
headed `*.generated.ts` never count, a generated-sounding name alone and a build folder inside src do; a cut-short
diff is read file by file and fails when even that is cut; a pasted copy of `parseRange` is sent back with
`parseRange` and its file and lines named, also with its whitespace changed, a copy in a test file is not,
similar-looking new code passes; a twin outside any function gets the neutral advice; with each switch off the turn is
byte-identical to no quality bundle. It checks long command and test-job output against `SHAPED_MAX_LINES` with the
log holding all of it; the answer unchanged with the switch off, without the extension, for short output, for a log
not kept or not visible to the session, and for a successful read (`grep -rn error`); a passing runner shaped with no
ERROR lines; the `--fast` sample; mutation feedback on and off, and an equivalent mutant dismissed.
`tests/node/quality/verify-hygiene-turn-start.test.ts` runs real turns over a real Node tool host, git and the
checkpoint store: a 600-line file a shell command wrote is over the cap, a helper copied with `sed` is named, the
person's uncommitted work is not counted, and a commit made during the turn does not hide its lines; with no
checkpoint port the same turns show the old measure (the built-in control). Mutants, each turning a proof red and then
restored: the lane's first five (`cap-ignored`, `dup-missed`, `output-switch-ignored`, `feedback-always`,
`property-asks-every-time`) and fourteen for the review's fixes (untracked files missed, no turn start, the start read
as HEAD, the stop gate on edits only, generated by name, `build/` anywhere, a cut diff passing, any read shaped, an
unseen log shaped, "0 failed" as an ERROR, equivalence ignored, any declaration named, `#` as a comment in TS, a
literal anchor). `server/features/quality/hygiene.test.ts` covers the server half on a local SQLite server.
