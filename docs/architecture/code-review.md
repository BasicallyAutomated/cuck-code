# The fresh-context diff reviewer (A5.48)

Round two's rank-4 item ([the quality program](quality-program.md)). At the end of a turn that changed files, a
second model reviews **the change**, never the coder's conversation, and every finding must survive an attempt to
refute it before the coder hears it. Its precision is tracked per project from the person's decisions, and a noisy
reviewer raises its own threshold. It runs only while the `diffReviewer` switch is on (tier B: off until the benchmark
says it helps).

Why it is built this way: self-feedback is the bottleneck of self-repair and a stronger model's feedback helps
(Olausson et al.); a reviewer works when it shares no context with the coder (Cognition); and up to a quarter of a
reviewer's suggestions on correct code are wrong, so a verify pass and a precision floor are what make it worth
listening to.

## The parts

| Part                 | File                                                           | What it does                                                                       |
| -------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| The reviewer         | `packages/agent-runtime/src/review/reviewer.ts`                | `createDiffReviewer`: round two's `ReviewPort`, the steps below                    |
| The diff             | `packages/agent-runtime/src/review/diff.ts`                    | the turn's change from the tool host, bounded; a turn's edits from its tool calls  |
| The prompts          | `packages/agent-runtime/src/review/prompt.ts`                  | the review and refute prompts, and the strict readers of their JSON answers        |
| The refute pass      | `packages/agent-runtime/src/review/refute.ts`                  | the anchor check, then one refute call per finding                                 |
| Precision            | `packages/agent-runtime/src/review/precision.ts`               | the share of decided findings confirmed, and the threshold it sets                 |
| The stop gate        | `packages/agent-runtime/src/quality/index.ts › reviewStopGate` | Q0's: the survivors go back to the coder as one message, bounded at 3 returns      |
| The `review` check   | `packages/agent-runtime/src/checks/kind-review.ts`             | the reviewer as a quality check outside a turn's end (a workflow milestone)        |
| The server's wiring  | `server/features/quality/lanes/review.ts`                      | the reviewer with the project's precision and a sink into the store                |
| The store and routes | `server/features/code-review/`                                 | every review and finding; `listCodeReviewFindings`, `decideCodeReviewFinding`      |
| The view             | `src/features/code/views/review/findings/`                     | the Review panel's findings section: precision, open findings, Confirm and Dismiss |
| The ladder review    | `packages/model-routing/src/ladder-climb.ts › reviewPrompt`    | the no-tests review of a subagent now reads the turn's edits, not its final words  |

## One review

1. **The diff.** For each changed path, `git.diff` of the working tree against **where the turn started**: its
   checkpoint's ref (`refs/cuck/checkpoints/<id>`, which the loop passes to the stop gate as `checkpointId` and the
   gate to the reviewer as `baseRef`), HEAD when there is no checkpoint (or it no longer resolves). So a coder that
   runs `git.commit` before it stops still has its change reviewed. A new untracked file comes from the working
   tree's own diff (only files git lists as added: an older uncommitted edit is not this turn's); without git a file
   is read whole and shown as added, or listed as deleted. Each file is capped at 20k characters and the whole diff
   at 60k, smallest diffs first (one large reformat cannot push every other file out), and every cut, ours or git's
   own, sets `truncated` and is said in the text. Nothing to diff: no model call, but the run is still filed as
   `no-diff`, and the Review panel says so.
2. **The brief** (`briefFor`): the task, the project's frozen spec (`<data folder>/spec.md`) and acceptance list
   (`<data folder>/acceptance.json`) when they exist, the verifier's checks (asked of the harness when the caller has
   no report), the assertion flags of each changed file (test protection's port, over the hunks' two sides), the
   diff and the threshold. There is no field for the transcript, and the proof asserts none reaches the model.
3. **The threshold** from the project's precision (below).
4. **One review call**, no tools, at one rung above the coder's tier (`pickOneRungUp`: by tier, so the session's
   router picks the model; a host may pass its own `pick` for "a different family"). The coder's tier is read from
   the session's latest finished turn, which is metadata, never sent to the model. An unreadable answer is asked
   once more; twice unreadable, the review **throws**, and the stop gate ends the turn not done (Q0's rule: a check
   that did not run is never a pass).
5. **Filtering**, mechanical: under the threshold (`below-threshold`); a file the change does not hold, a line
   outside the change by more than 3 lines, or a line that is no line (`unanchored`: a guess about code the reviewer
   did not see); already returned in this turn (`repeated`).
6. **The refute pass**: each remaining finding, most severe first and at most 8, is put to a separate call that tries
   to refute it against the same brief the reviewer read (task, spec, acceptance list, checks, the diff and its cut
   note; still no transcript), so a finding that breaks an acceptance item is not refuted as "not asked for".
   Refuted: dropped with the refuter's reason. A refutation that cannot be read leaves the finding standing: a real
   defect is never dropped because a call failed. Past the cap a finding is filed as `capped`, never lost.
7. **The survivors** (`returned`) go back to the coder through `reviewStopGate`. Every finding, with its fate and
   reason, goes to the host's `ReviewSink`.

A finding goes back **once per turn**. Found again after a return, it is filed for the person as `repeated` and not
sent back, so the loop cannot go round forever on a finding the coder will not or cannot fix. The coder's last words
at that stop (the stop gate's `lastText`, on `ReviewInput` for filing only) are kept on the run as its `coder_note`
and shown beside the repeated finding: "say why it is out of scope" reaches the person, never a model. The turn key is
the session, its latest finished turn (stores list no running turn) and the turn's input.

## Precision

The person decides the findings the reviewer stood behind (`returned`, `repeated`): **Confirm** (a real problem) or
**Dismiss** (not one). Precision is confirmed ÷ decided over the latest 50 decisions (`PRECISION_WINDOW`: an
all-time count would keep an old noisy spell's floor in place, and under a high threshold little is left to confirm),
and is unknown below 5 decisions. A `repeated` finding whose original return in the same session and task was also
decided counts once.

| Precision         | Sent back       |
| ----------------- | --------------- |
| unknown, or ≥ 80% | every severity  |
| 60% to under 80%  | medium and high |
| under 60%         | high only       |

The threshold is read at each review (`PrecisionSource`, the store's counts), so a dismissal changes the next review.
A refuted, unanchored or under-threshold finding cannot be decided (the route answers 400): it never reached the
coder, so it says nothing about the reviewer's precision.

## The store

`server/features/code-review/migrations/0001_code_review.sql`, both dialects: `code_review_runs` (one per review:
session, task, model, threshold, diff size, whether it was cut, its outcome `reviewed` or `no-diff`, the coder's
note) and `code_review_findings` (one per finding: path, line, severity, the concrete failure, its fate and reason,
and the person's decision). The list answers every finding still waiting for a decision (however many reviews came
after it) plus the newest 100 of any fate, and the latest run, so a partial or empty review is said in the panel. A
failed write is logged and never fails the turn.
Without the code-review module running here the lane plugs in nothing, and the runtime's stub reviewer finds
nothing (`quality/stubs/review.ts` stays a no-op so a bundle never makes a model call of its own).

## The ladder's no-tests review

A subagent's finished turn with no tests used to be reviewed from its **final text** (`reviewPrompt(task,
finalText(turn))`), so a confident summary of work never done passed. It now reads `diffFromSteps(turn.steps)`: the
inputs of the turn's successful `write_file` and `edit_file` calls. Only when the turn recorded no edits (work done
through shell commands) are its final words shown, labelled as the agent's claim, not evidence. A diff cut to fit
(there, or by the prompt's own 16k cap) says so in the prompt.

## Not built yet

- The turn's end status naming open findings ("done, 1 review finding open"): a repeated finding is filed for the
  person and shown in the Review panel with the coder's note, but the turn still ends plain `done`.
- The check budget showing the reviewer's precision (OUTCOMES' lane owns the check budget's files).

## Proof

`tests/unit/quality/verify-code-review.test.ts` on a planted change (`add` now subtracts): no reviewer request carries
the coder's words (the session's history included), no tools, one rung up; the planted bug survives the refute pass, a
planted false finding is refuted, a far one is dropped before any refute call; under the floor a medium finding is
no longer sent back; a finding goes back once per turn; an unreadable review throws; through the real turn loop the
finding reaches the coder as one message and the turn ends done; the ladder prompt reads the edits; the `review`
check fails with findings and is skipped with no diff. Also: a change committed during the turn is still reviewed
against the turn's checkpoint, through the real loop too (against HEAD it is filed `no-diff`); a finding on an
unchanged file or a non-line is unanchored; past the cap of 8 findings are `capped`; the refuter reads the reviewer's
whole brief; a repeated finding files the coder's note and no model sees it; a large file cannot crowd the rest out
and every cut is said. Mutants caught: transcript-leaked, refute-skipped (injected), and in source a brief reading
the session's turns, an anchor check switched off, the base ignored, the checkpoint not threaded by the loop, an
unknown file anchored, the capped findings dropped, a refuter given task and diff only, files in path order.
`server/features/code-review/verify-code-review.test.ts` on a real local server: every fate kept, a refuted finding
not decidable, dismissals lower the precision and the next review's medium finding is `below-threshold` (mutant: the
lane without its precision source); a returned finding and its repeat count once, the coder's note and the latest run
reach the view; an undecided finding stays listed after 120 newer rows; the precision counts the latest 50 decisions
(mutants: all-time counting, a repeat counted twice, the open list cut off).
