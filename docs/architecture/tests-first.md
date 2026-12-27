# Tests-first mode (A5.10)

An optional per-session mode (docs/design/DESIGN.md › Harness ideas 5): the agent writes the failing tests first, a
person approves them as the specification, and only then does it implement. It is a workflow state beside the five
permission modes, not a sixth one: the mode picker is untouched, and a session's mode (Plan, Manual, Auto-edit, Auto,
Bypass) still decides who is asked about each action.

## The phases

| Phase               | What the agent may do                                                                                | Leaves when                                                           |
| ------------------- | ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `writing`           | Edit test files only (a test folder, `*.test.*`, `*.spec.*`, `*_test.*`, `test_*.py`). Run anything. | `prove`: the tests ran on the current code and every file FAILS       |
| `awaiting_approval` | Nothing is edited. The card is in front of the person.                                               | the person answers                                                    |
| `implementing`      | Edit anything but the approved test files.                                                           | `complete`: every approved test passes                                |
| `reapproval`        | Nothing is edited.                                                                                   | an approved test changed since the approval; the person answers again |
| `done`              | Everything.                                                                                          |                                                                       |

## The code

- `packages/agent-runtime/src/modes/tests-first.ts`: the pure policy and the record (`decideAction`, `submitProof`, `decide`,
  `checkIntegrity`, `complete`), one `TESTS_FIRST_POLICY` record so the proof can run the claims against a broken copy.
- `server/features/tests-first/`: `createTestsFirstService(store, ports)` (./service.ts) and the app's side of it:
  - `store.ts`: `code_session_tests_first`, one row per session the mode is on for (the record whole, its owner as a
    column, the base commit, the last check's refusal), in the shared subset: both dialects, so local mode has it;
  - `ports.ts`: the real ports over the session's worktree (its project folder). The tests run as background jobs on
    a snapshot of the tree as it is now (A2.22, `projectTestJobs`), one job per test file with the project's test
    command; hashes are the files' SHA-256 in the worktree; what changed is the tree now against the tree when the
    mode was switched on (two checkpoint commits, untracked files included, the project data folder left out);
  - `host.ts`: the gate on the session's tool host: `fs.write`, `fs.edit`, `fs.move` and `fs.delete` are decided
    before the host sees them, a refusal is the host's `permission_denied` with the policy's reason;
  - `access.ts`: the three endpoints' answers, and `testsFirstWiring`, which `sessions/service.ts` calls where it
    builds a turn's host (the hub's turn and an engine run's): the host gated, and at a turn's end that finished
    (`done`) the check: `prove` in `writing`, `complete` in `implementing`, the refusal kept for the card;
  - `module.ts`: `getCodeSessionTestsFirst`, `setCodeSessionTestsFirst` (the composer's switch; on takes the
    tree as it is as the base) and `answerCodeSessionTestsFirst` (src/api/contract/tests-first.ts). In both module
    lists (server/features/index.ts).

<!-- feature: code -->

- `src/features/code/views/tests-first/`: the approval card (approve / ask for changes / reject) as a side-bar tab of
  the Code tab (`panel.ts`, shown while `testsFirstServed()`), over the api (`api-source.ts`, `ServedTestsFirst.tsx`:
  it reads again when the agent stops, and twice after, since the check runs after the reply), and the composer's
  **Tests first** switch, a row of the agent's options menu (`use-tests-first-switch.ts`, ../tools/AgentOptions.tsx).

<!-- /feature -->

## Rules that are silent when broken

1. **A spec must fail first.** `submitProof` refuses a file whose tests all pass ("specify nothing new"), a crashed
   run (nothing was checked), an empty file, and any source change made in phase 1 (a command that wrote source is
   caught here, since only edits go through the gate).
2. **Only the session's person answers.** `decide` checks the caller against the record's owner; the agent has no
   endpoint for it. Approve pins the hashes shown on the card.
3. **An approved test is fixed.** At the gate an edit of one is refused; behind the gate (a command, a formatter,
   a merge) every `gate` and `answer` re-hashes the approved files and `checkIntegrity` moves the session to
   `reapproval`, so a weakened test is shown to the person again instead of silently counting. `complete` re-checks too.
4. **Done needs the approved tests to pass**, all of them, none missing from the run.
5. **Edit and reject go back to `writing`** with the person's words as `feedback` (reject also forgets the files). A
   new proof is needed before another card.

## Not built yet

- A realtime event for the card (it polls after a reply ends) and a `tests_first` agent part in the transcript.
- A context section telling the agent its phase at the start of each turn (today it learns it from the gate's
  refusals and the person's note).

## Proof

`server/features/tests-first/verify-tests-first.test.ts` (`vitest run --project server`):
the real `server/main.ts` on a fresh SQLite app folder, a stand-in vendor the only fake. In writing a
source edit is refused and a test file is written; a test that already passes is refused at the turn's end; the
failing one waits for approval with its hash; with the row's owner switched between launches an approval is
refused (403), the state is the same after a relaunch, and approve pins the shown hashes; an edit of the approved
test while implementing is refused; done comes only once the approved test passes; with the mode off the same kind
of edit lands (negative control). Mutants (`testing/child.ts`): `gateSkipped` and `approvedEditable`, each caught.
The pure policy's claims and the card: `node scripts/verify/tests-first.ts`.
