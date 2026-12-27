# The supervisor and the spend tripwire

Two W3 lines (lane cc31) that watch agents nobody is watching. The reviewer asks "is this action safe?"; the
supervisor asks "is this agent actually making progress on its goal?" (A2b.8). The spend tripwire pauses every agent
in the app when its AI spend suddenly jumps (A2b.13), because a runaway loop shows up as spend first. Design:
DESIGN § The supervisor, § Harness ideas 16 and § Long-horizon (role chains, one-step
escalation). The shapes are cc27's (`packages/agent-runtime/src/contract/supervisor.ts`); the endpoints are
`src/api/contract/supervisor-status.ts`. In `LOCAL_MODULES` since L.6.

## The supervisor (`server/features/supervisor/`)

| File            | Holds                                                                                                                                                                                                                |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `snapshot.ts`   | What it reads, in system scope: running and waiting sessions, their saved events and pending prompts, queued runs, the ledger                                                                                        |
| `checks.ts`     | The mechanical checks, pure: one signal per target (prompt, loop, burn, stall, stuck queue, in that order)                                                                                                           |
| `judgment.ts`   | The cheap model's verdict (on track, drifting, stuck) on the Fast tier, billed under the feature key `supervisor`; output cap `SUPERVISOR_MAX_OUTPUT_TOKENS` (2,048: room to reason first; a cut-off answer says so) |
| `ladder.ts`     | The escalation ladder, pure: nudge, restart from the checkpoint, a stronger model, pause, reassign; one rung at a time                                                                                               |
| `effects.ts`    | What each rung does on this server, through the queue, the live turns and the notifications                                                                                                                          |
| `hold.ts`       | The queue's park check wrapped: a paused target's queued work parks at its claim while its inbox item is open                                                                                                        |
| `thresholds.ts` | Thresholds per project and per organisation, resolved key by key (project, organisation, defaults), clamped                                                                                                          |
| `service.ts`    | One pass: snapshot, checks, judgment when due, the ladder's decision, the inbox item, the effect, the event                                                                                                          |
| `rules.ts`      | The defaults and the rules the checks follow (one switch per check: what verify-supervisor breaks)                                                                                                                   |

The rules, each proven by `node scripts/verify/supervisor.ts`:

- **One pass a minute, one step per target.** The pass is a job with one dedupe key per minute slot, so several
  servers make one pass. Each target (`session:<id>`, `subagent:<id>`, `run:<id>`) has a row in
  `supervisor_targets` with the last rung taken and when.
- **What counts as trouble** (thresholds, minutes unless said): a permission prompt unanswered for 15; the same tool
  call (name and input) or the same error 5 times in the last 30 steps; $2 spent in 30 minutes with no change (an
  edit, a write, a move, a delete, a commit), no test run and no message; no event for 10 while running; a queued run
  not started after 10. When several hold, the one a person can act on soonest wins.
- **A running turn is judged on itself** (2026-11-29: a session's earlier turns filled the loop window, and a turn
  with no Edit call was called looping and stopped). The steps, the last event, the burn's spend and progress are
  the running turn's: its reply's run key (the live turns, else its saved `turn.started`), else its events since it
  began; the burn window starts at the turn's start when that is later. No running turn, no steps. A turn read in
  from a transcript writes no events and never counts.
- **Each agent's repeats are its own.** A step an outside engine's subagent made carries `by` (Claude Code's
  `parent_tool_use_id`), and its `inputKey` digests the call's whole input (the step itself names only an Edit's
  file). While the engine's own background agents work (`backgroundSince`), only the agent's own steps count for a
  loop, and **no rung that stops the turn is taken** (restart, pause): the session goes to its person (`reassign`)
  instead, so a workflow's lanes are never killed by the supervisor alone.
- **Its turns wait for the session.** A nudge to a session that is answering, and a restart's "continue" while the
  stopped turn winds down, wait in the queue and start once the session is idle (automations.md › Turns); such a
  waiting run is not queue-stuck. One queued before a restart of the app never starts after it: the restart stopped
  the reply it was about, and a restart never carries a chat on by itself (`work-queue/turns.ts` drops it).
- **Its turns are its own words.** The transcript shows a supervisor turn as its note, never as the person's message,
  and the goal it restates is the person's latest own words, never an earlier check (`sessions/system-notes.ts`).
- **The judgment** runs only when no mechanical check holds, at most once per session per `judgeEveryMinutes` (10 to
  15, default 12; the slot is a compare-and-swap on `judged_at`). It reads the goal (the latest turn's input, the supervisor's own words unwrapped) and the
  trail (tool names and outcomes, never file contents). An unreadable answer is "on track": a judgment never blocks
  work by itself. A turn with no tool step yet, or younger than one slot, is not judged and its slot is kept
  (2026-12-01: the first pass after a turn began judged it 41 seconds in, still reasoning, and the empty trail read
  "no recent steps have been recorded").
- **Plan mode is measured as Plan mode.** Writing files is off there, so its progress is the plan: `submit_plan` counts
  as progress, the judgment is told code is off (`PLAN_MODE_JUDGMENT`), and a nudge says "You're in Plan mode: writing
  files is off. Put the change in submit_plan." instead of asking for the next step. It never asks a Plan-mode
  session for code (2026-12-01: "only a todo list was written; no actual code has been implemented").
- **The ladder climbs one rung per `escalateAfterMinutes`** (default 5) while the trouble lasts: nudge (a queued
  status-check turn restating the goal), restart (the live turn stopped, its running run handed back to the queue,
  which resumes it from its last finished step), a stronger model (the coder chain's next tier, `escalate` of
  @cuckcode/model-routing, recorded on the target), pause (the live turn stopped, running runs parked through their
  own lease, queued work held), reassign (the person is told). A rung that cannot be taken here is skipped upwards.
  A target that recovers goes green and starts from the bottom next time; a pause or a hand-over holds until its
  inbox item is dismissed.
- **Every step is written on the session** (`supervisor_events`: the signal, the action, the light, the ledger
  context of a judgment) **and filed in the attention inbox** (kind `supervisor`; a pause and a hand-over are pushed).
  Amber while the supervisor is still helping the agent, red once it has paused or handed it on.

## The turn loop's loop breaker (`packages/agent-runtime/src/loop/loop-breaker.ts`)

The supervisor sees a loop a minute later, from outside; the loop breaker sees it at the next step, inside the turn.
Both count repeats with one detector (`supervisor/repeats.ts`). On for the server's turns (`DEFAULT_LOOP_BREAKER`, every
threshold a setting of `LoopDeps.loopBreaker`); absent, the loop runs as before it.

- **A repeated call**: the same tool with the same or nearly the same input 3 times in a row (nearly: only for
  bookkeeping, a to-do list ticked off; any other call must repeat exactly), or one bookkeeping tool 5 times with
  nothing changed. First a note in the next model request naming the next action: in Plan mode `PLAN_LOOP_ACTION` ("Put
  the change in submit_plan"), otherwise `WORK_LOOP_ACTION` ("do the step: call the tool that makes the change, or say
  what blocks you"). If it goes on: a Plan-mode turn whose port can force a tool (`ModelPort.toolChoice`: the billed
  port; OpenAI-compatible servers get `tool_choice: "required"`, Anthropic the tool alone, as its current models refuse
  a forced choice) is held to submit_plan for one step; otherwise, or if that step submits no plan, the turn ends
  `interrupted` with a note to the person.
- **Overthinking**: two rounds in a row of long reasoning (20,000 characters) that change nothing lower the effort one
  level for up to two calls; the person's effort is back as soon as a call changes something (a file, a command that
  ran, the plan). A per-turn override, never the saved choice. Each change is a note on the turn (`Turn.notes`), shown
  under the reply: "Effort lowered for 1 step to break a loop; back to High now."
- **Thought loops** (`loop/thought-loop.ts`, 2026-12-21): inside ONE call, the reasoning or the words repeat the
  same passage 6 times in a row (lines and sentences alike once case and spacing are folded, or nearly alike with the
  same numbers). `streamRound` cuts the call as it streams (its request aborted); its step keeps one copy, saved as
  cut (`max_tokens`, no calls); the person gets a note, the model is told what it repeated and to take the next
  step, and the effort comes down as for overthinking. The 3rd cut in a turn ends it `interrupted`. On 9,793 real
  reasoning steps on apphost it found the two real loops (one of 381,391 characters, 770 s) and nothing else.
  Off with the "thoughtLoops" protection. A call the person stops keeps what it reasoned so far (stop reason
  `cancelled`); the page drops a reply's stream that does not end within 2 s of an accepted Stop and follows the
  reply again (`STOP_END_GRACE_MS`).

## The spend tripwire (`server/features/spend-tripwire/`)

- **The rules** are rolling windows of BILLED spend against a fixed amount: by default $15 in any 15 minutes or $40
  in any 60 (`DEFAULT_RULES`). A subscription's equivalent cost (`billed` false) and an unpriced call add nothing;
  the equivalent spend is shown apart. The old rule (`factor` × the normal rate, above the floor) is checked only when
  an admin saved it (`relative`). Settings are the organisation's (`updateSpendTripwire`, `org.manage`).
- **A trip is a row**; the partial unique index on open trips is the claim, so two servers checking at the same
  moment trip once. The check runs every minute for every organisation that spent in the last day.
- **Billed Cuck Code work pauses** (2026-12-02: Claude Code, OpenCode and Codex are never refused or stopped,
  and a $0 model of the person's own keeps running; `hold.ts`): each running run is parked through its own lease
  (`waiting_on_person`, naming the first admin's inbox item), every queued run parks when the queue claims it (the
  queue's park check is wrapped while a trip is open), the live turns of this app's agent on a billed model are
  stopped and named, a new turn of it on a billed model is refused (`startInHub`), and billing passes over every
  billed model of a call's chain (a chain with a local model goes on there; with none the call says why).
- **The admins** (members whose role holds `org.manage`) each get an inbox item of kind `spend_tripwire`, pushed.
- **Resume** (`resumeSpendTripwire`, `org.manage`): the trip closes, exactly the runs it parked are resumed, the
  items are done. Nothing trips for the grace after it (30 minutes), and from then on only spend after the resume
  counts. The trip keeps the rule, the billed and equivalent spend, its top contributors and the turns it stopped.
- **The settings** live on the Spending tab beside the limits (`src/app/spend/SpendTripwire.tsx`,
  `TripwireDialog.tsx`): each rule as a bar of its window's billed spend, the editor at `?tripwire=edit` (admins only).

<!-- feature: code -->

## The Code tab's chip

`src/features/code/panels/supervisor/`: a section above the agent's transcript (the panel registry's `agent` slot),
its own lazy chunk: the project's worst light ("Supervisor: helping an agent"), a sheet with the latest steps, and a
danger callout while the organisation's tripwire holds its billed work: what tripped it, the equivalent spend apart,
who spent it, the turns it stopped and the runs waiting, with Resume for an admin and a link to the tripwire's settings.

<!-- /feature -->

## What is not wired yet

- (Wired since: a permission prompt and a failed turn call `superviseSessionNow`, and a session's next turn runs on
  the supervisor's `model_override` unless the person picked a model; `server/features/sessions/wiring.ts`, proven
  by `node scripts/verify/sessions.ts --only wiring` check 5b with its mutant.)
- The ledger has no `supervisor` context kind: a judgment bills under the session's context with feature `supervisor`.

## Proofs

| Line          | Proof                                                                                                                                                                                                                            |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A2b.8, A2b.13 | `node scripts/verify/supervisor.ts` (`server/features/supervisor/verify-supervisor.test.ts`), `server/features/spend-tripwire/tripwire-local.test.ts`, `rules-local.test.ts`, `hold-local.test.ts`, `claude-reply-local.test.ts` |
| A2b.8         | `tests/browser/supervisor/supervisor-chip.test.tsx` (the chip) <!-- feature: code -->                                                                                                                                            |
| review 11-25  | `server/features/supervisor/judgment-cap.test.ts`: the verdict arrives under the shipped cap; at the old 200 it is cut off and says so                                                                                           |
| live 11-29    | `server/features/supervisor/running-turn-window.test.ts`: earlier turns' Edits are not the running turn's loop, its own are; an earlier turn's spend is not its burn                                                             |
| live 11-29    | `server/features/supervisor/background-work.test.ts`, `background-stop.test.ts`: lanes' steps are no loop while background agents work, the agent's own repeat is; no rung stops the turn then                                   |
| live 11-29    | `server/features/supervisor/answering-session.test.ts`: a restart's "continue" and a nudge wait for the answering session, then run (never "already answering")                                                                  |
| live 12-01    | `server/features/sessions/restart-note.test.ts`: a check queued before a restart is dropped; a supervisor turn reads as its note; its goal is the person's                                                                       |
| live 12-01    | `tests/unit/agent-runtime/loop-breaker.test.ts`: a repeat gets a note, then one step held to submit_plan, then the turn's end; long reasoning lowers the effort until a change                                                   |
| live 12-21    | `tests/unit/agent-runtime/thought-loop-turn.test.ts`, `loop/thought-loop.test.ts`: a looping call is cut as it streams and the turn goes on; the 3rd cut ends it; a stopped call keeps its reasoning                             |
| live 12-01    | `server/features/supervisor/plan-mode.test.ts`: a Plan-mode nudge names submit_plan, never code; the judgment is told code is off; a turn with no trail yet is not judged                                                        |
