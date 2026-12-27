# The live progress board

One page per plan (ledger A2b.18; DESIGN § How this plan is tracked, § Planning mode, in depth, § Harness ideas 8). The plan is a
project's **ledger-style plan file**: `LEDGER.md` at the project's root, or `plans/<name>.ledger.md` in the project data folder. The board shows where the
work stands without anyone estimating anything: every number is a count of lines in the file.

| Piece           | Where                                        | What it does                                                                                                          |
| --------------- | -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| The plan reader | `server/features/progress/ledger.ts`         | the file as data: lines (`- [ ] **ID** …`), waves, phases, the sections that hold nothing owed                        |
| Blockers        | `server/features/progress/blockers.ts`       | the `blocked on …` clauses of an open line, sorted into a person, a question, a machine, a lane or a gate             |
| The board       | `server/features/progress/board.ts`          | counts, lanes (current step, last activity, quiet), blocked lines with the state of what they wait on, open questions |
| The write-back  | `server/features/progress/writeback.ts`      | an answer appended to the plan as one bullet under the line it unblocks                                               |
| The service     | `server/features/progress/service.ts`        | `progressView` and `answerProgressQuestion` over a `ProgressSource`                                                   |
| The real source | `server/features/progress/source.ts`         | plan files through the project's harness host; lanes, sessions' events, batches, machines and the queue as the person |
| The page's API  | `src/api/contract/progress.ts`               | `GET …/progress` and `POST …/progress/answers` on `/v1/code/projects/:projectId`                                      |
| The panel       | `src/features/code/views/progress/`          | the Code tab's bottom panel (a lazy chunk), with its catalog `src/copy/en/progress.ts` <!-- feature: code -->         |
| The agent tool  | `packages/agent-runtime/src/tools/progress/` | `get_plan_progress` (read-only), over `server/features/progress/tool-port.ts`                                         |

## What is counted

- A **line** is `- [ ] **ID** …` (open) or `- [x] **ID** …` (done) at the left margin. Its detail is the indented text after it.
- Sections headed **Retired, Later, Intake or Cut** hold nothing owed: their lines are read and never counted, as the ledger's own rules say.
- A **wave** is named in the head's parentheses: `(W3)`, `(new; W3)`. A line that names none is counted under "No wave named". A
  **phase** is the `####` heading's key (`#### A2b: Long-horizon…` is `A2b`).
- Per group: **done**, **left** (not done) and **blocked** (open, with something unresolved it waits on). Totals are the sum; nothing is
  projected, and no date is ever shown.

## What a line waits on

An open line's indented `blocked on …` (also `waiting on …`, `PENDING on …`, `owner-blocked`) clause is read, up to the first `;` or
unmatched `)`. A "was blocked on …" is history and ignored. The clause is sorted by its words, and an unknown one is **Something else**
and shown as written:

| Kind     | Read as                                                      | State added from live data                                              |
| -------- | ------------------------------------------------------------ | ----------------------------------------------------------------------- |
| question | `question <batch>-q<n>`: a batched question (A2b.12)         | `open`, or `answered` once the file records the answer                  |
| lane     | another ledger line's id (`A2b.18`), or a lane name (`cc29`) | the line's state in the file (`done` resolves it), or the lane's status |
| person   | owner, decision, approval, go-ahead, consent                 | none                                                                    |
| machine  | machine, rig, worker, VM, Windows PC, GPU …                  | `online` or `offline`, when a machine the person may see is named       |
| gate     | gate, T1/T2/T3, verify, browser, proof …                     | the project's queue: `running`, `queued` or `idle`                      |

A blocker that settled (an answered question, a line the file now shows done) is **resolved**: it is not counted and is not listed.

## Lanes

Each lane shows its branch, status, the ledger lines its title names, the agent's **current step** (the tool and what it works on, from
the newest saved step of its sessions) and **last activity**: the newest of the lane's own record and its sessions' events. A lane that is
**active** and has shown nothing for longer than the quiet limit (20 minutes) is **quiet**: flagged with a badge, a mark and the words,
never colour alone. A lane that is `ready` (waiting in the merge queue) is not quiet; it is waiting by design.

## Answering a question

The page lists the open batched questions of the project (the attention module's batches) with the agent's assumption, its recommended
option (pre-selected, never sent until the person presses the button) and the lines the answer moves. Answering:

1. goes through the attention module's own `answerBatchQuestion` (an overturning answer still makes its one follow-up task);
2. then appends **one bullet** to the plan, under each line it unblocks: `- answered 2026-11-16: Balanced (question <id>)`. Nothing
   else in the file changes, the `blocked on question …` clause stays as history, and the parser reads the answer as the clause's
   resolution, so the line leaves the blocked list and the counts follow. A line moves when it names the question as its blocker,
   or waits on a person while the question names the line's id.

The write goes through the project's harness host (the way plans and knowledge are written), with a version check: a plan that
changed meanwhile is a conflict, never overwritten. If the write fails after the answer was recorded, answering again only writes the
plan (a question is never answered twice). The agent can read the board (`get_plan_progress`) and can neither answer nor edit it.

## Proof

`tests/unit/progress/` (the pure core and the service over an in-memory source: the counts against a hand recount of a fixture and a
recount of this repository's own `LEDGER.md`, the quiet flag, the blocker kinds, the answer moving its line, each with a caught mutant).

The page: `tests/browser/progress/` (desktop and phone width, light and dark). <!-- feature: code -->
