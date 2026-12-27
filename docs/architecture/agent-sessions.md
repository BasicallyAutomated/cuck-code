# Agent sessions, the engine, modes and the reviewer

What lane CC9 (wave W2) built on `@cuckcode/agent-runtime`: the turn loop with its journal, the engine that resumes and
drains, sessions that survive a refresh, the five modes, `auto`'s reviewer, model tiers, the ledger
contexts, and a chat that borrows a sandbox. The ports and the contract are in [the agent runtime](agent-runtime.md).

## The turn loop and its journal (A2.2, A2.16, A2.31)

`runTurn` (`packages/agent-runtime/src/loop.ts`) runs one turn: history and the input go to the model; each tool call
it asks for is validated, gated under the session's mode as it is NOW, journalled, and run; the results go back to the
model, until it ends the turn, the profile's step limit, a stop, a drain or a failure. The pieces live in
`packages/agent-runtime/src/loop/`:

- `prepare.ts` builds what a turn sends first: the history (rewound turns left out, older material replaced by its
  one summary, `compaction/`), the system prompt and the tool list; `startingContext` calls it too (`context.ts`).
  Over `budgetTokens` (120k) of history all but the newest ~`keepRecentTokens` (30k by SIZE, cut between rounds, maybe
  inside a turn) is summarised; kept long results beyond the newest five go as re-readable stand-ins (`keep.ts`); the
  divider's "before → after" is the history really sent. `compactNow` is a person's `/compact` (composer, options
  menu, `POST …/sessions/:id/compact`, `server/features/sessions/compact.ts`): the same, now; refused (409) while a
  reply runs. Claude Code compacts its own session (`/compact [focus]` passed bare by `turnMessage`); its
  `compact_boundary` is a divider labelled Claude Code's, with its own numbers. The composer's menu also holds the
  per-session "Claude Code session" switch (the runs-on endpoint's `claudeCode` field); a project has no such default.
- `tool-step.ts` runs one call: allow/deny rules first (A2.14: a denial refuses, an allow skips the prompt, never
  Plan's refusal), then `decide`; a write is journalled as `tool.started` BEFORE it runs. Every refusal names its
  rule (A2.42, `gate.ts` › `Refusal`: `mode.<mode>`, `rules.deny.<n>` with the rule as written, `plan.policy`,
  `invariants`, `hook.*`, `person.declined`) on the step's outcome, and what lifts it; a refused command is handed
  back as a `hand_back` card with Run and Copy (server/features/approvals/hand-backs.ts).
- `request.ts` holds what a call asks for: the person's model and effort (`modelChoice`, A2.17), the tools offered at
  that step (the profile's plus any the session wrote for itself, A2.9). It keeps the call's reasoning, which the loop
  saves on the model step (`Step.thinking`, `thinkingMs`; shown, never sent back to the model). Reasoning that
  resumes after text in the same call starts with `REASONING_BREAK` (a blank line) in the delta itself, so the live
  part and the saved text stay the same.
- `output-limit.ts`: a call that hits its output limit (`max_tokens`) does not end the turn. Plain text goes back as
  the assistant's with a request to continue (the reply's text joins on, `view.ts` › `replyText`); a call cut inside
  its arguments is never run, its result tells the model to split the change; after 3 hits in a row the turn ends
  `interrupted`, saying to pick a model with a larger limit or work in smaller steps. A call that names no output limit
  asks each hop for its model's own (`upToModelLimit`, `server/features/accounts/billing.ts`; 8,192 when uncatalogued).
- `reasoning.ts` (`ReasoningFold`) turns reasoning deltas into ONE growing `thinking` part per model call, re-sent at
  its index a line or so at a time, and at least once a second while it grows (`REASONING_ANNOUNCE_MS`); the server's reply view (`server/features/sessions/view.ts`), the chat (same
  engine) and the CLI's local backend use it, and a reply rebuilt from its steps carries the same parts. Claude Code's
  stream-JSON `thinking` blocks reach the same parts through the relay (`server/features/sessions/relayed-turn.ts`).
- `activity.ts` says what the turn does while no part says it (2026-11-25, the owner):
  `streamRound` emits a `model` activity as each call starts (with `note` when a local model server is starting or
  busy), `writing_tool` while the model writes a call's arguments (`tool_use.delta`, its target once readable), and
  `null` at the model's first words; `reviewerWithActivity` wraps the reviewer for the turn (`reviewing` while it
  decides). Hosts send it as `message.activity` to a client that asks (`liveActivity`); the Code tab's status line
  (`src/features/code/state/turn-status.ts`) reads it with the parts, so a running turn is never blank. A followed
  `run_command`'s card stays `pending` until the host has started it, and its foreground grace counts from then.
- `history.ts` turns steps back into messages; a tool result carrying an `image` reaches the model as an image block;
  a result that `parked` (`ask_user`) ends the turn waiting for the person.
- `checkpoint.ts` makes the turn's checkpoint (and a drain's) through `CheckpointPort` only.
- `tiers.ts` routes a task to a tier by its signals (A2.32): a reasoned request for a higher one, one-step escalation,
  Frontier's three ways in and its caps.
- `watch.ts` is the reviewer's rolling re-check over the last actions.

The journal (`packages/agent-runtime/src/journal/`) is written at every step boundary. Replaying it keeps the finished
steps, reports a call that started and never finished as NOT re-run, and runs a call that never started.
`sqliteJournal` puts it in any SQLite driver (WAL, synchronous full).

## Local mode (A2.2)

The CLI's first local runtime (`packages/cli/src/local/`, kept behind `legacyLocal` since L.10: a plain `cuck` now
boots or attaches to the app folder's engine, [the app](local-mode.md)) ran the agent in the CLI's process over one
SQLite file in the state folder (`store.ts`: projects, sessions, turns, the journal, a ledger row per
model call with account `local`), a `ModelPort` over Anthropic's Messages API with the key from the environment held
in memory (`model.ts`), behind the SDK's `Backend` (`backend.ts`), so the CLI's terminal UI, headless mode and resume
run unchanged. Its sessions are client-hosted: each call goes to the CLI's own tool host as a `tool.request`; in
`plan` a call that would change anything is never sent. Proof: `packages/cli/test/local.test.ts`.

## The engine (A2.2)

`server/features/engine/engine.ts` (`startEngine`) holds the engine's durable parts (in-process since Q4, [the
engine](engine.md)): its journal file,
open turns resumed at start, a drain on stop that pauses each turn at its next step boundary with a `:drain`
checkpoint. Saves wait while the hub store is down and are flushed when it answers; `keys.ts` holds the keys it was
given in memory, never on disk. `model-port.ts` is the server's `ModelPort`: `billedStream`, role reviewer, summariser
or coder by context, every call on the ledger under the feature `AGENT_FEATURE_KEY` (`agent`) with its context
(A2.35; ledger migration 0003 moved earlier rows); `spend.ts` rolls spend up person → session → task.

## Sessions (A2.3, A2.4)

`server/features/sessions/` serves the code session endpoints of `src/api/contract/code.ts` over the runtime. A turn runs
in the live registry (`live.ts`), never in the request that started it: leaving or refreshing the page does not stop
it, and re-sending the same reply id re-attaches: every event once (offsets in memory and `agent_turn_events`), those
after `resumeAfter`, or with `snapshot` the reply as it stands in one head, then the later ones (`reply-snapshot.ts`).
The tables are `server/features/sessions/migrations/`.

- Modes are clamped to the person's ceiling (`ceilingOf`: the server's person grants `code.mode.auto` and
  `code.mode.bypass`, lowered by the mode of the lane the session works in, `laneOfSession`); a mode above it is
  refused at start, as a switch and at a reply's start (403), never lowered silently.
  The Code tab offers all five (`src/features/code/views/Modes.tsx`) and says why a pick was refused. <!-- feature: code -->
- Checkpoints are the session's hidden refs `refs/cuck/checkpoints/<session>/<n>` (`hosting.ts` opens the project's
  tool host FOR the session, through `server/features/git/checkpoint-port.ts`), so every turn's host and the restore
  endpoint's see them.
- A finished turn's cards (permission prompts as answered, edits as decided, checkpoints) are read back from its saved
  events (`cards.ts`) into the transcript.
- `message-pages.ts`: `listCodeSessionMessages` is a page at a time, keyset-paged on the turn and bounded by `limit`
  and by size (`PAGE_CHARS`); a saved reply's long tool arguments, results and reasoning are previews (`clipped`), and
  `getCodeSessionMessage` answers the message whole. A 1,716-turn session's page was 2 MB before (2026-11-29).
- `rewind.ts`: `rewindCodeSession` puts back the conversation, the files or both (`restore`); the conversation needs no
  checkpoint, on any harness (`rewound_at`, the journal's `rewind`, Claude Code's fork: `claude-rewind.ts`).
  `getCodeSessionContext` is the runtime's `startingContext`, the same build as the next system prompt.
  The Code tab's `src/features/code/views/Context.tsx` lists it, and a reply's history action rewinds. <!-- feature: code -->
- A client-hosted session (`toolHost: 'client'`, the CLI's; `client-host.ts`, `agent_sessions.tool_host`) runs its
  loop here and its tools on the person's machine: each call goes out as a `tool.request` on the reply's stream and
  waits for `submitCodeToolResult` (only for a call that session waits on; Stop or ten minutes of silence end it).
  The client's host asks its user, so the server's own prompt is not shown twice; in `plan` a call that would change
  anything is never sent. The hub opens no tool host and keeps no checkpoint for it: restore and rewind are refused.
- `sweep.ts` ends turns a stopped process left `running` as `interrupted` (at start and every two minutes; idle
  again): the reply reads back stopped with a restart note, nothing sent in the person's name (`system-notes.ts`).
- **The crew** (`crew.ts`, A2.7): each reply runs a crew (`@cuckcode/agent-runtime/subagents`, at most six at once)
  on a second runtime over a view of the same tool host that neither switches its mode nor replaces who answers its
  prompts, so the host stays in the parent's mode and a subagent's question surfaces in the parent's reply, labelled
  with who asked. Its model calls are metered per ledger context (the billed port still bills them); each subagent's
  calls ask for the tier of its routing record (`routeSubagent`, A2.32) and its card shows that record's reason
  (A2.33). With the routing ladder (A2.39, `ladder.ts`): the organisation's list and the session's mode
  (`../models/ladder.ts`: `ai_model_ladders`, `ai_routing_modes`; a session's mode, else its project's, else on) are
  read once per reply, the router and the no-tests reviews run on the hosting's billed model, and `pinnedRequest`
  (`hosting.ts`) hands billing the entry's model (a pin that keeps its tier) and effort, and bills the router as `fast`. Each model's best-practice note (`../models/best-practices.ts`, `ai_model_best_practices`, Lab › Models › Best practices) reaches the parent in `list_models` and in a named worker's start (`worker-models.ts`). `listCodeSubagents` answers it, every change goes to the person as a `code.crew` realtime event
  (ephemeral, coalesced to one per 150 ms, the list whole), and `actOnCodeSubagent` is a card's pause, resume or
  stop. When the reply ends, what still runs is stopped and the list keeps how each ended.

The AI surface: `get_session` (`packages/agent-runtime/src/tools/sessions/`, in the code profile) summarises one of
the person's own sessions; one it cannot read is answered as withheld.

### Mid-turn messages and settings (2026-11-29)

`steerCodeMessage` queues a message for the running reply (`steers.ts`, in memory per process). This app's agent takes
it before its next model call, after the round's results (`steers` option, `packages/agent-runtime/src/loop/steer.ts`;
kept on the turn as `Turn.steers`, so later history has it where it landed). Claude Code is written it on stdin at once
and echoes it where it took it (`--replay-user-messages`): at its next tool boundary, or as its own turn after its last
answer, which `engines/run.ts` › `oneTurn` holds the reply for. A landed one is a `steer` part (`afterStep`); one the
reply missed is `carried` and `mid-turn.ts` starts the next reply with it once the reply is released
(`LiveTurns.release`; `claimStart` lets the page ask for the same reply first); a stopped reply returns them. Settings:
the model and effort are read when a reply starts, the mode applies live, and a runs-on change mid-reply waits in
`pending-settings.ts` until the release (the answer's `pending`), applied in order before a carried reply starts.

### Main-turn Auto (A2.39)

The same ladder places the session's OWN reply (`main-route.ts`, question 2026-11-22). Per message, in
`startInHub`: a model the person picked always wins (no router call) — the message's, else the one saved on the
session (`choice.ts` › `savedChoiceOver`, field by field, so a client that sends none still runs on it); `modelId: 'auto'` (`/model auto`, the hub's
`auto`) is routed whatever the mode; no model picked is routed while the session's routing mode is on (its own, else
its project's, else on: the shipped default, so a session without a pick now runs on the router's entry instead of the
host's default); mode off and no pick runs on the host's default (and the supervisor's stronger model) as before. One
Fast router call (`routerPrompt` / `parseRouterAnswer` / `assignEntry`, billed `fast`) picks the entry from the message;
the reply asks for its model and effort (the person's `/effort` wins) and starts with a `model_route` part (entry,
place, model, effort, the one line why; the Code tab draws it, `views/routing/route-renderer.ts`). A failed or refused
reply, or the supervisor's stronger-model rung, moves the next reply up one entry with no router call (`climbLadder`,
`escalation`); after a reply that worked, the router places the next one again. Frontier stays closed to the router
(only a person opens it) and billing still logs every hop. Only a code session's reply is routed (an assistant chat
keeps its own picker), only on a hosting that routes (`SessionHosting.routeMainTurn`: the app's own; a proof's scripted
hosting opts in), and a peer's engine or Claude Code gets no `auto`. The Code tab's options menu offers Auto first
(the default while routing is on; with it off, Auto names `auto` and "Default model" is the host's), the session's
routing switch (`setRoutingMode`, `session` scope) and a link to Lab › Models.

### A picked model never switches (2026-11-25)

A model the person picked (the message's or the session's, not `auto`) pins the reply's own calls: every coder step,
continuations after an output-limit cut, a resume, and a subagent that inherits the main model. `inReplyLedger` sets
the reply scope's `pinnedModelId`; `hosting.ts` › `personPicked` marks those calls `personPicked` (never the router,
a review, a check, the decision model, compaction or a reviewer: their chains are unchanged); billing then walks no
chain, only that model on any of the person's accounts that serve it (a 429 is tried once more on the same account
first). When it cannot run (no account, a held or refused key, rate limited, a spend limit's downgrade, a block, its
server not answering, a vendor error), `accounts/picked-model.ts` › `PickedModelError` says why in plain words, the
model port makes that the step's text and a `model_unavailable` failure (`done.failure`), and the turn ends `failed`
with the work before it kept; the reply's error is `model_unavailable` and the Code tab offers Retry (the same message
on the model selected now). No pick, or Auto, routes and falls back as before. A Claude account that runs out ends the
reply the same way unless the project's own `whenOut: api` moves the work to the API's chain (that setting is the
person's choice to switch models; the reply is then not pinned). The model trail's mismatch line stays as a safety net.

## The attention inbox, batched questions and the morning brief (A2b.7, A2b.12, A2b.14)

One list of everything that waits on a person, questions an agent asks without stopping, and a brief each morning.

- **The inbox** (`server/features/attention/`). `attention_items` is one row per person and source (`approval:<id>`,
  `permission:<id>`, `parked:<session>`, `turn:<id>`, `batch:<id>`): filing the same source again changes nothing, so a
  re-read never makes a second badge and a read or dismissed item stays so. Approvals are read through the approvals
  service (`listApprovals`), never its tables, and leave the inbox at the next read once decided elsewhere. Sessions
  file a permission prompt waiting, a parked session, and a finished or failed turn (a failure is kind `supervisor`,
  a finish `review`: the contract has no kinds of its own for them). Reading the inbox files what is new, a sweep
  every five minutes does it for people with recent sessions, and a new item that nothing else announces is pushed
  once (an approval is not: the approvals module already notifies its assignee). Rows are the person's own; the badge is
  open and unread.
- **Batched questions** (`packages/agent-runtime/src/questions/`, host side `server/features/attention/questions.ts`).
  `ask_later` records a question with the assumption the agent goes on with; a non-blocking one returns at once and
  the turn carries on, a blocking one parks the turn like `ask_user`. The questions of a session pile into one
  `question_batch` part and one inbox item, answered one by one (`answerAttentionQuestion`). An answer that picks
  another option than the assumed one, or writes text, makes ONE follow-up task (`question_follow_ups`, unique per
  question) linked on the question; one that keeps the assumption makes none, and a second answer is refused. The
  tool exists where a host passes `createQuestionToolSet(questionSink(services, owner))` in `extraToolSets`.
- **The morning brief** (`server/features/briefs/`). A tick every five minutes enqueues `briefs.run`; a person whose
  local clock is past their morning hour (default 07:00, time zone from their settings) and who has no brief for
  their local day gets one: what finished and failed since the previous brief (the last day for the first), what
  still waits in the inbox, and the ledger's cost with unpriced calls counted and named. `unique (user_id, day)` is
  the once-a-day rule, so restarts and racing processes make exactly one, with one notification that opens it. An
  empty night says it was quiet.

The page is `src/features/attention/` (a lazy tab: the inbox, `?view=brief` the brief and its settings). <!-- feature: attention -->

## The reviewer (A2.5)

`modelReviewer` (`packages/agent-runtime/src/gate/reviewer.ts`) is `auto`'s reviewer: deterministic screens first
(credentials, destructive or piped-to-shell commands, paths outside the project, text that addresses the reviewer),
then a model call where the session's text sits only inside an untrusted envelope it cannot close. Only an exact
`{"verdict":"allow"}` allows; anything else, a tool call, a timeout or a throw is the person's prompt.
The person may add rules of their own (Settings › Personalization › "Rules for Auto mode's reviewer",
`Personalization.reviewerRules`, at most 2,000 characters): `reviewerFor` (`server/features/sessions/hosting.ts`)
hands them to `modelReviewer` as `guidance`, read per review after the screens pass and added to the system prompt
AFTER the fixed rules, labelled as theirs, fenced, with the answer format restated last (`reviewerSystem`). They can
add to the fixed rules, never remove one, and no rule loosens a screen. A project has no rules of its own yet.
A tool may resolve its call before the gate (`prepare`: what will actually run, so the card names it) and put a
changed action through the gate again while it runs (`gateAgain`: the rules, the mode, the reviewer, the person).
`gate/host.ts` answers the tool host's own permission requests through the same gate, under the session's live mode.

## A chat borrows a sandbox (A2.10)

A chat profile has no sandbox. `borrowedSandboxToolSet(lender)` (`packages/agent-runtime/src/profiles/borrow.ts`) gives
it `run_in_sandbox` (the first call starts one), `sandbox_status` and `hand_sandbox_to_project`.

The server's lender (`server/features/sessions/borrow.ts`) starts it through the runner the code module uses, admitted
through the machine's reservation; its folder is a person-scope project folder named by a fresh id, and handing it
over creates the person's code project with THAT id, so the project's sandbox is the chat's, files and all.
`agent_borrowed_sandboxes` remembers which sandbox each chat session borrowed.

## Chats with no project (2026-11-24)

A projectless chat is an agent session with no project around it: no folder, no file, git, shell or sandbox tools.
`AgentSession.projectId` stays a non-null string through the runtime (making it nullable broke 583 call sites in the
ports, the ledger contexts and the hosting), so the session's project is the person's hidden **chats container**: one
`code_projects` row of kind `chats` per person
(`server/features/code/projects-migrations/0003_chats_container.sql`), personal, made on first use, with no folder on
disk. The scope predicate (`projects-repo.ts › visibleTo`) never answers a container, so
it is never listed, never offered to the hub and never opened for code (`openForCode` is `not_found`); backups, the
scratch sweep and the folder move skip it. What makes the session projectless is how its turn is built
(`server/features/sessions/projectless-runtime.ts`): `PROJECTLESS_PROFILE`'s folders (web, memory, ask, todo, the
person's machines and fleet, subagents, the person's other chats: `list_agents`, `send_message`, `get_session`, the
directory and its hand-over joined like any chat's), of the server's own sets only those that need no project (web search,
knowledge bases, AutoHUB, credentials by name, capability gaps, SSH machines, other projects read-only, imports), no tool host, no instruction
files, plans, lanes, checks or verifier, and this app's agent (never a peer or an SSH placement: each works in a
folder; Claude Code only when the person switched it on, below). A file tool the model names anyway is refused with the profile's `unofferedTool` line
("this chat has no folder … Move into a project…").

The endpoints are `server/features/sessions/projectless.ts`: `POST /v1/code/chats` (never a Scratch project),
`GET /v1/code/chats` (the person's open chats; the session picker's per-project list reads the container too) and
`POST /v1/code/chats/:sessionId/move` ("Move into a project…": the session and its subagents, every turn kept, into
an existing project the person may work in or a new personal one made like a Scratch promotion; refused while it
answers). The Code tab lists them under Chats (`/code?chat=<id>` opens one), and a new assistant chat's agent starts
in one (`server/features/chat/agent.ts`), its header offering the same move and Harness menu (`startConversationAgent`
starts it before a first reply: [outside engines](../backend/outside-engines.md)). Scratch: a folder, no project yet.

**On Claude Code.** The Claude Code switch works in a projectless chat. Claude Code needs a working folder, so each
chat gets its own empty private one (`engine-files.ts › chatFolderOf`, `<data area>/chat-folders/<sessionId>`, beside the
engine files, never under the projects root or in a project, no git, never listed), made on its first Claude Code turn
and removed when the chat is closed, deleted or moved. The run is lent the same AutoHUB and Cuck Code tools bridge
minus the project-only tools (`/mcp`'s project, document and worktree tools; no tool host, lanes or crew on Claude
Code), is saved into the chat like any Claude Code turn, and starts from the handoff of the chat's earlier turns.
"Move into a project…" copies each account's Claude Code transcript into the project folder's name with its `cwd`
rewritten (`claude-transcript-move.ts`), so the next turn resumes there.

**Pictures.** A picture attached to a projectless chat (png, jpeg, gif, webp, within the Claude Code lane's size rules)
goes to the model as an image block of its message: the turn input carries a marker line and the chat's model port adds
the block to that message on every turn (`server/features/chat/projectless-pictures.ts`); a request that fails because
of the picture is sent again without it. On Claude Code the picture is a block as in a project
(`claude-turn.ts`). Other files keep their behaviour (text inline, the rest named). Proof:
`server/features/sessions/projectless.test.ts`, `server/features/sessions/projectless-claude.test.ts`,
`server/features/chat/projectless-pictures.test.ts`, `server/features/chat/chat-agent.test.ts`,
`tests/unit/features/code/projectless-chats.test.tsx`.

## Proofs

| Line                  | Proof                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A2.2                  | `server/features/engine/engine.test.ts`, `tests/unit/agent-runtime/engine.test.ts`                                                                                                                                                                                                                                                                                                                                                                                   |
| A2.3                  | `node scripts/verify/sessions.ts` (`server/features/sessions/verify-sessions*.test.ts`)                                                                                                                                                                                                                                                                                                                                                                              |
| A2.4                  | `tests/unit/agent-runtime/session.test.ts`, the ceiling check in verify-sessions                                                                                                                                                                                                                                                                                                                                                                                     |
| A2.7                  | verify-crew (archived with server mode, `archive/server-mode`); its support file was deleted in 89dc92a61 (it is in git history before that commit)                                                                                                                                                                                                                                                                                                                  |
| A2.5                  | `node scripts/verify/reviewer.ts` (scripted, mutants); `--real-model --provider anthropic --model … --key-file …` against a vendor model; the person's rules: `tests/unit/agent-runtime/reviewer-guidance.test.ts`; the session's context, safe commands, memory and the recalibrated screens over 21 real actions: `tests/unit/agent-runtime/reviewer-context.test.ts`, and against a real model `FIREWORKS_API_KEY=… node scripts/verify/reviewer-session-eval.ts` |
| A2.42                 | verify-hand-backs (archived with server mode, `archive/server-mode`), `node scripts/verify/tui-clipboard.ts` (tmux over SSH), `packages/cli/test/clipboard.test.tsx`                                                                                                                                                                                                                                                                                                 |
| A2.10                 | `node scripts/verify/borrow.ts` (`server/features/sessions/verify-borrow.ts`, Docker)                                                                                                                                                                                                                                                                                                                                                                                |
| A2b.7, A2b.12, A2b.14 | `server/features/attention/attention-local.test.ts` (the engine), `tests/node/agent-runtime/questions.test.ts`; the server-mode verify-attention is archived                                                                                                                                                                                                                                                                                                         |
| A2b.7                 | `tests/unit/features/attention/page.test.tsx` (the page) <!-- feature: attention -->                                                                                                                                                                                                                                                                                                                                                                                 |
| A2.32                 | `node scripts/verify/model-tiers.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| A2.39                 | `node scripts/verify/model-ladder.ts`, `server/features/models/verify-ladder.test.ts`; main-turn Auto: `server/features/sessions/verify-main-route.test.ts`                                                                                                                                                                                                                                                                                                          |
| A2.35                 | `node scripts/verify/ai-accounts.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Line                  | Proof                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------                                                                                                                                                                                                                                                   |
| A2.2                  | `server/features/engine/engine.test.ts`, `tests/unit/agent-runtime/engine.test.ts`                                                                                                                                                                                                                                                                                                                                                                                   |
| A2.3                  | `node scripts/verify/sessions.ts` (`server/features/sessions/verify-sessions*.test.ts`)                                                                                                                                                                                                                                                                                                                                                                              |
| A2.4                  | `tests/unit/agent-runtime/session.test.ts`, the ceiling check in verify-sessions                                                                                                                                                                                                                                                                                                                                                                                     |
| A2.7                  | verify-crew (archived with server mode, `archive/server-mode`); its support file was deleted in 89dc92a61 (it is in git history before that commit)                                                                                                                                                                                                                                                                                                                  |
| A2.5                  | `node scripts/verify/reviewer.ts` (scripted, mutants); `--real-model --provider anthropic --model … --key-file …` against a vendor model; the person's rules: `tests/unit/agent-runtime/reviewer-guidance.test.ts`                                                                                                                                                                                                                                                   |
| A2.42                 | verify-hand-backs (archived with server mode, `archive/server-mode`), `node scripts/verify/tui-clipboard.ts` (tmux over SSH), `packages/cli/test/clipboard.test.tsx`                                                                                                                                                                                                                                                                                                 |
| A2.10                 | `node scripts/verify/borrow.ts` (`server/features/sessions/verify-borrow.ts`, Docker)                                                                                                                                                                                                                                                                                                                                                                                |
| A2b.7, A2b.12, A2b.14 | `server/features/attention/attention-local.test.ts` (the engine), `tests/node/agent-runtime/questions.test.ts`; the server-mode verify-attention is archived                                                                                                                                                                                                                                                                                                         |
| A2b.7                 | `tests/unit/features/attention/page.test.tsx` (the page) <!-- feature: attention -->                                                                                                                                                                                                                                                                                                                                                                                 |
| A2.32                 | `node scripts/verify/model-tiers.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| A2.39                 | `node scripts/verify/model-ladder.ts`, `server/features/models/verify-ladder.test.ts`; main-turn Auto: `server/features/sessions/verify-main-route.test.ts`                                                                                                                                                                                                                                                                                                          |
| A2.35                 | `node scripts/verify/ai-accounts.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Live activity         | `server/features/sessions/verify-live-activity.test.ts` (a slow stand-in over a real socket and the LAN forwarder; negative control), `tests/unit/features/code/turn-status.test.tsx`                                                                                                                                                                                                                                                                                |
