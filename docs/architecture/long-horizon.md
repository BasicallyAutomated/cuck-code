# The long-horizon harness (round two, HORIZON, A5.46)

Long work is multi-session work: waves, lanes and handoffs. A session that starts from a summary loses what the last
one touched, a list of goals in Markdown gets rewritten until it says "done", and a turn that claims success without
running anything leaves a red tree for the next one. The harness makes each of these a **seam the agent cannot
quietly drop**: a list it cannot flip by typing, a start that runs the smoke check, an end gate, and a ledger of files
kept outside every summary. Each part is a switch of the [quality program](quality-program.md).

| Part              | Switch            | Tier | Where                                                                                          |
| ----------------- | ----------------- | ---- | ---------------------------------------------------------------------------------------------- |
| File-state ledger | `fileStateLedger` | A    | `packages/agent-runtime/src/journal/file-state.ts`, `server/features/acceptance/file-state.ts` |
| Session start     | `sessionStart`    | A    | `server/features/sessions/session-start.ts`                                                    |
| Session end       | `sessionEnd`      | A    | `server/features/sessions/session-end.ts`                                                      |
| Acceptance list   | `acceptanceList`  | B    | `packages/agent-runtime/src/tools/acceptance/`, `server/features/acceptance/`                  |
| ExecPlan sections | `execPlan`        | B    | `server/features/memory/documents/exec-plan.ts`                                                |

The lane's wiring is one file, `server/features/quality/lanes/horizon.ts`: the ledger port, the start slots and the
end gate.

## The file-state ledger

Every finished tool step is folded into entries `{path, op, why, turnId}` (`fileStateEntriesOf`): a read is
`examined`, an edit `modified`, a whole-file write to a path the ledger has not seen `created`, a delete `deleted`,
and `mv`, `git mv`, `rm` and `cp` are read from a shell command's text (a move is `deleted` plus `created`). The why
is the first sentence of the round the call was made in. A failed call records nothing. This app's tools and Claude
Code's (`Read`, `Write`, `Edit`, `Bash`) map the same way, so a relayed turn's saved steps give the same entries
(`fileStateOfSteps`).

- The turn loop feeds the ledger after each step (Q0's `recordFileState` seam, only while the switch is on). The
  server keeps it in `code_file_state` (append only; read back folded: one row per path, the strongest op wins, a
  bounded snapshot). The runtime's own port, used without a server, is a bounded in-memory one.
- **Every agent handoff carries it**: the documents service appends `### Files (the file-state ledger)` to any
  handoff an agent writes, its own or the one the server writes at a turn's end
  (`server/features/memory/documents/service.ts › withLedger`). A ledger section already in the body (a handoff
  started from the last one) is replaced by this session's.
- A session's starting context shows its own ledger after a resume or a compaction, and a new session the newest
  other session's (the `fileLedger` slot). CONTEXT puts it in the compaction summary; CLAUDE snapshots it at
  Claude Code's PreCompact.

## The session's start

Slots of the starting context's composer (`server/features/sessions/start-context.ts` places them), for an in-hub
session and for a Claude Code run alike:

| Slot         | What it says                                                                                    |
| ------------ | ----------------------------------------------------------------------------------------------- |
| `smoke`      | the tree, its branch, uncommitted files and `git log -10`; then the init and the smoke check    |
| `plan`       | the plan document's Progress (what remains), and the ExecPlan sections it lacks (`execPlan` on) |
| `acceptance` | the open acceptance items and the frozen spec's non-goals and done-when (`acceptanceList` on)   |
| `handoff`    | the last session's Progress and what is still open                                              |
| `fileLedger` | the ledger (see above)                                                                          |

The smoke command is the acceptance list's **approved** `smoke` (adopted with the list, changed only by a person's
card: an agent editing the file never changes what runs), else the definition of done's check named `smoke`; the init
is the list's approved `init`. In-hub they run **once per session** where the session's commands run, bounded at five
minutes; the init runs once per tree and is never stopped midway (a stop leaves the start "not run", never red, and it
is tried at the next turn). **A Claude Code run never runs them at its start** (its context is built in seconds, and
the person's other sessions share the folder): it is told to run them first, with the newest result in its folder
when there is one. **A red smoke check is the first task**: its part leads with `FIRST TASK: … fails`, before the plan
and the handoff, and says how to waive it (`Smoke waived: <why>`).

## The session's end

The `session-end` stop gate, last in `STOP_GATE_ORDER` (after the definition of done, the reviewer and the hygiene
checks). It looks only at a turn that **changed files**, and returns it (bounded by the runtime: three times, then
`not done: <check>`) when:

- the session started with a red smoke check, this is its first turn that changed files, and a re-run (one per turn;
  a returned turn re-runs only after it did something) still fails. A line `Smoke waived: <why>` in the turn's last
  message waives it for the session; later turns are never held to it;
- no check ran after the turn's last edit: a check tool (`mark_passing` counts, even failing), or a command whose
  HEAD word runs one (`pnpm test`, `tsc`, `go test`, `heavy … -- pnpm typecheck`; never `echo test`). A docs-only
  change passes, and so does a line `Not checked: <why>`;
- untracked files the turn made read as scratch by their ending or folder (`*.log`, `*.orig`, `*.rej`, `*.bak`, `~`,
  `tmp/`, `scratch/`; a shell redirect's target too; never a prefix such as `template.ts`), unless `Scratch kept:
<why>`;
- `.cuck/acceptance.json` or `.cuck/spec.md` (by a file tool, or a command naming it) differs from what it should hold
  (the server's last write in that tree, else the committed copy; the spec's adopted copy): it is **put back**, and
  the turn is told to use the cards (`acceptanceList` on). The server's own writes are never taken for an edit, and
  `mark_passing` declares them (`ownWrites`) so an approved plan's scope watch skips them too;
- the project keeps a plan that is still OPEN and the turn did not write its Progress (`execPlan` on). A plan document
  whose status line says it is closed or done (`Status: closed …`, written by the person's Close plan) never asks.

Every escape a message offers is one the gate accepts. Stated reasons are logged. The checks are pure
(`sessionEndVerdict`); the gate gathers the facts. The program's "a commit where the project
allows it" is the session's checkpoint for now: no project setting lets an agent commit on its own yet.

## The acceptance list

`.cuck/acceptance.json` in the repository: `{version: 1, init?, smoke?, items: [{id, title, verify, passes,
evidence}]}`, where `verify` is `{command}` (exit 0 passes) or `{check}` (a check of the definition of done). Every
item starts failing. `.cuck/spec.md` beside it is the frozen spec (goals, non-goals, constraints, done-when). The
file is the list; the server keeps what the file cannot be trusted with (`server/features/acceptance/migrations`):

- **the adoption** (`code_acceptance_lists`): a list is adopted once, by a person reading it on the panel or the server
  finding the file exactly as committed in the tree's HEAD, never from an agent's uncommitted file (until then every
  item is `unapproved` while enforced). It keeps the approved init and smoke commands and the spec as adopted;
- **the approved criteria** (`code_acceptance_items`): an item's id, title and verify, hashed. An item whose criteria
  differ is `unapproved`: it never counts and cannot run. An approved item taken out of the file is `missing`: it
  counts as failing until a person accepts its removal;
- **the server's writes** (`code_acceptance_writes`): the list as last written in each tree; every write re-reads the
  file under the tree's lock (a verify runs for minutes: a person's accept meanwhile is never lost);
- **every run** (`code_acceptance_runs`): the command, its exit code and the end of its output;
- **the proposals** (`code_acceptance_proposals`): criteria changes waiting for a person.

States: `passing` (a passing run of the current criteria, and the file agrees), `failing`, `unverified` (the file
says passing, no run of the current criteria behind it), `unapproved`, `missing`. While the list is not enforced
(`acceptanceList` off) the file is taken as written: `passing` or `failing`.

The agent's tools (`acceptance` folder, given by the server as `createAcceptanceToolSet`, lent to Claude Code runs).
All three carry `qualitySwitch: 'acceptanceList'`: while it is off they are not offered or lent at all
(`switchedOn`), so the off arm's tool list is the one before round two:

- `get_acceptance`: the list, the states, the spec, the init and smoke commands. A read.
- `mark_passing(id)`: the server RUNS the item's verify in the session's tree, records the run, and writes `passes`
  and the evidence from the exit code. Its only input is the id: there is nothing to type evidence into.
- `propose_acceptance_change(reason, add?, change?, remove?, init?, smoke?)`: a card for a person. The Code tab's
  **Acceptance** panel (`src/features/code/views/acceptance`) shows the list and the proposals with Accept and Drop
  (`acceptCodeAcceptanceProposal`, `dropCodeAcceptanceProposal`; work access). Accepting writes the file in the
  proposing session's tree (its lane's worktree) and the project's folder where it still applies (changed and new
  items start failing), and approves their criteria and commands.

Test protection (TESTS, A5.45) keeps both files read-only to the agent's file tools; the end gate and the approved
criteria hold even without it.

## ExecPlan sections

With `execPlan` on, the plan keeps **Progress** (timestamped: done and remaining), **Decision Log**, **Surprises &
Discoveries** and **Outcomes & Retrospective**. An agent's handoff without a Progress section is refused (a person's
edit never is); the handoff the server writes at a turn's end has one; the plan slot names the missing sections;
and the end gate asks for the plan's Progress while the plan is open. A plan's own status line (the first line starting
`Status:`, `closed`, `done` and the like) ends it: the person's Close plan writes one (server/features/knowledge/close-plan.ts),
the plan slot then says the plan is closed and records earlier work, and nothing asks for its sections.

## Proof

- `server/features/acceptance/verify-acceptance.test.ts`: a failing verify is refused and recorded, a passing one
  flips the item with its evidence, the tool takes only an id; a typed `passes` is `unverified` while enforced; an
  edited item is `unapproved` and cannot run, a proposal changes nothing until accepted on the route, a dropped one
  never; a red smoke check is the first part and the end gate holds the turn until a re-run passes, and returns a
  turn with no check after its last edit or with scratch left. Mutants `evidence-typed-not-run` and
  `criteria-editable` (`ACCEPTANCE_RULES`) are caught.
- `server/features/acceptance/verify-acceptance-guards.test.ts`: an agent's uncommitted list is not adopted, a
  committed one is; a removed approved item is `missing`; the approved smoke runs, not the file's; a shell edit of the
  list is put back and `mark_passing`'s own write is not; an accepted change lands in a lane's tree and the project's;
  a verify held open while a person accepts a change loses nothing; a Claude Code start runs nothing and a stopped
  in-hub start is not red; the end gate's escapes (docs only, `Not checked:`, `Scratch kept:`, `Smoke waived:`) pass.
  Mutant `pass-of-old-criteria` (`runMatchesCriteria`) is caught. `server/features/sessions/session-end.test.ts`: head
  words, scratch names, Claude Code's `mcp__` names, and the plan-progress rule holding only an open plan (a closed
  status line passes; no status line, an open one or a step's status in a list still asks).
  `server/features/knowledge/plan-close.test.ts`: the person's close ends the plan record `closed` with its open steps
  left open and marks the plan document closed (a new version, nothing deleted).
- `server/features/acceptance/verify-file-state.test.ts`: the mapping and the fold; a real turn of the runtime feeds
  the server's ledger with the round's words, and nothing with the switch off; both kinds of handoff carry it, and the
  mutant `ledger-missing-from-handoff` (`HANDOFF_RULES`) is caught; under ExecPlan a handoff without Progress is
  refused; a handoff started from the last one carries this session's ledger; the acceptance tools are offered and
  lent only with their switch on.
