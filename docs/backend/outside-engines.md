# Outside engines and Claude accounts

A session can run on an outside agent program instead of the server's own loop: **Claude Code** (`claude -p`) or
**OpenCode** (`opencode serve`) (ledger A4e.4, A4e.9; design § Claude Code and the server talking to each other, 2).
The server relays the conversation both ways, turns the engine's permission prompts into the same cards the runtime
draws, and puts the cost the engine reports on the ledger, marked as reported. A project is assigned one Claude
account per person, strictly (A4e.5), and the terminal's `claude` launcher uses the same assignment (A4h.5).
Subscription rollover is a stub that is never available (A4e.6, owner decision D12).

Code: `server/features/engines/` (the adapters, the relay, the sign-in), `server/features/accounts/claude.ts` (the
assignment and the rollover answer), `packages/cli/src/claude/` (the launcher), and Settings › Claude Code accounts
(`src/app/ai-accounts/claude/`). The contract is `ExternalEnginePort` (`packages/agent-runtime/src/contract/engines.ts`).

## Anthropic's terms, applied

The rules come from `docs/w0/A0.7-anthropic-terms.md`:

| Rule                                                               | Where it holds                                                                                                          |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| A subscription is used only through the unmodified `claude` binary | OpenCode is refused a subscription (`wrong-kind`, `engines/accounts.ts`, and again in the adapter)                      |
| Sign-in completes through Anthropic's own flow; no token is held   | A `claude-subscription` account has no secret: create refuses one, update refuses one (`accounts/claude.ts`)            |
| No pooling: one account is one person's                            | A subscription is scope `person`; the assignment is per project AND person; another person's account is invisible (404) |
| Isolation per account through `CLAUDE_CONFIG_DIR`                  | Each account has its own config folder and home (0700, never a link), one per organisation and account                  |
| No automatic switching after a limit                               | `NO_ROLLOVER` (`engines/rollover.ts`): every answer is `not_available` and the work parks until that account resets     |

## Which account a run is

`engineAccountFor` (`engines/accounts.ts`) decides, and it never falls back:

- **Claude Code** runs as the project's assigned Claude account for this person (`ai_claude_assignments`). No row:
  `EngineRefused('no-account')`, and no process is started. A deleted account deletes its assignments (cascade), so
  the project becomes unassigned rather than re-billed.
- **OpenCode** runs on the API-key account the project's pool bills now ("Billed to"). A parked or unassigned pool is
  a refusal. A chat on the OpenCode harness (below) runs as the account that serves its model instead.
- **Codex** runs as the account the caller picked for it (`accounts/codex.ts`: one of the person's own ChatGPT plans,
  `chatgpt-subscription`, or an OpenAI key they may use), else the OpenAI key the pool bills; a chat's turn picks a
  plan first (`chat-harnesses/codex/runtime.ts`). A plan is pass-through like a Claude subscription: Codex's own
  `codex login --device-auth` signs it in under the account's own `CODEX_HOME` (`chat-harnesses/codex/sign-in.ts`).

`accountSignIns` then turns the account into one run's sign-in (`engines/sign-in.ts`): a subscription's folders, or
a key opened from the vault for that run only. The engine's environment is **built, not inherited**: a short
allowlist of host variables (PATH, locale, temp) plus the sign-in. The server's database URL, its sealing key and
any vendor key or Claude token set on the host never reach the engine.

## The adapters

| Engine      | How it runs                                                                                                                                                                          | Permission prompts                                                                                                                                                                        | Cost                                                                      |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Claude Code | `claude -p` with stream-JSON in and out (`claude-stream.ts`), `--permission-mode` from the session's mode                                                                            | `--permission-prompt-tool mcp__gate__approve`: a one-tool MCP server on 127.0.0.1, private to the run (`permission-bridge.ts`)                                                            | Each `result`'s own share of the session's running total (below)          |
| OpenCode    | `opencode serve` on 127.0.0.1 behind basic auth with a per-run password; its own config, data, cache, state folders                                                                  | The session's mode becomes OpenCode's `permission` setting; each `ask` is a `permission.updated` event, answered over HTTP                                                                | A completed assistant message's `cost` and `tokens`                       |
| Codex       | `codex app-server` over stdio JSON-RPC (`codex-rpc.ts`, `codex-events.ts`) in the account's own `CODEX_HOME`; `thread/start` or `thread/resume`, `turn/start`, `turn/steer` mid-turn | The mode is Codex's own policy and sandbox (`CODEX_MODES`: Ask `untrusted`, Auto its own reviewer); each approval request (command, file change, MCP tool elicitation) waits for the card | Tokens only (the thread total's growth per turn): no price, the gap named |

Both speak the same `EngineEvent`s. Every string that leaves an adapter (text, a tool's target, an error from
stderr) is scrubbed first: the run's own key and the well-known token shapes (`server/core/secrets/redact.ts`).

## The relay

`relayRun` (`engines/relay.ts`) reads a run's events until it ends:

- text and tool calls go to the session's transcript (the `RelaySink`, which the sessions server provides);
- a `permission` event becomes a `permission_request` card (`cardFor`: edit, execute or vcs; options allow once,
  allow for the session, deny) and waits for `decide`: the person, or `auto`'s reviewer. A failure is a deny;
- a `cost` event becomes a ledger row (`engines/ledger.ts`): `reported_by` names the engine, `billed` is false on a
  subscription (the equivalent cost, not billed), and a cost the engine did not report is null with the gap
  `engine-reported-none`, never a zero. Its `input_tokens` is every input token the turn read: Claude Code's
  `input_tokens` (the fresh part, a handful with the cache warm) plus `cache_read_input_tokens` and
  `cache_creation_input_tokens`, which are also kept as `cache_read_tokens` / `cache_write_tokens`; `latency_ms` is
  the CLI's `duration_ms` (review 2026-11-25, `engines/claude-usage.test.ts`).
- Claude Code is booked per model message as it lands (spend tripwire research 2026-12-02): each `assistant` line's
  `message.usage` is counted once by its message id (the lines of a message repeat it) and priced from the catalogue
  (1-hour cache writes at 2x input) as a `cost.step` row (`booking` `step`, no hub spend row). The result then writes
  a `settle` row: the stated cost less what the steps booked (it may be negative), with no tokens, and the hub gets
  one spend row with the result's whole figure. A long reply on an API key is then spread over its run, which the
  spend tripwire's rolling windows read as it ran, not as one lump at its end (`engines/claude-steps.test.ts`,
  `spend-tripwire/claude-reply-local.test.ts`).
- Claude Code's `total_cost_usd` is the SESSION's running total, and a `--resume`d process continues it from the last
  `cost-state` line of its transcript (written when a process ends with its stdin closed or on SIGTERM, never on
  SIGKILL). So a turn's cost is its result's `model_usage_since_last_result` (summed); on a CLI that does not say it,
  the total's growth from what the transcript held before the run (`engines/claude-restore.ts`, read before the process
  starts). Counted from 0 instead, a resumed run's first row held the whole session's restored total (found 2026-11-30;
  `engines/verify-claude-resume-cost.test.ts`, `scripts/claude-cost-overcount.ts` estimates
  what the ledger already holds).

`startEngineRun` (`engines/run.ts`) is the whole path: account, sign-in, adapter, relay. A session reaches it through
`sessions/on-claude-code.ts` (below).

## Sessions on a project's Claude account

2026-11-20: a project's sessions use its Claude account's usage instead of the API. When a person's project
resolves to a Claude account (its own assignment, else their app default: `sessionEngineFor`, `accounts/claude.ts`),
each reply of a Code session, a scratch session or a Chat-as-agent turn in it runs as ONE `claude` run
(`CLAUDE_CODE_BINARY`, the pinned binary in the serve image or the `claude` on a person's PATH) under that account's
folder, in the project's folder, through `startEngineRun` with the reply's message (`oneTurn`: its `result` ends the
turn, the binary stops, the next turn resumes its session by id, kept per session and account in
`engine_claude_sessions`, engines migration 0002). Its text, tool calls and cards land in the session's timeline
(`sessions/relayed-turn.ts`, shared with a peer's engine), its prompts are answered under the session's mode, Stop
stops it, and its reported cost is on the ledger under the account's label (Billed to it; a subscription's figure
is not billed). Every run is its own process with its own `--mcp-config`: two projects on two accounts, or one account
on two projects, run at the same time, each only as its own account.

- **Background agents and Stop** (2026-12-01): an answer given while Claude Code's own background agents or workflows
  work carries `more`, and the turn (and its process) holds until they report back; a message sent meanwhile is a
  steer. The person's Stop (`cancelCodeMessage` → `live.stopByPerson`) then first stops only the main agent's answer
  under way (Claude Code's `interrupt` control request, as Escape in its terminal; nothing is sent when it is idle) and
  the reply says the agents go on; a second Stop stops everything. Any other stop (supervisor, tripwire) is `cancel`.
  Proof: `server/features/sessions/stop-background-agents.test.ts`.
- **Its permission mode is Claude Code's own** (2026-12-01: no second layer). A switch of the chat's mode while
  a reply runs (`switchMode`) reaches the running `claude` at once as its `set_permission_mode` control request
  (`sessions/claude-live-mode.ts`, `ClaudeCodeEngine.setMode`), not at the next reply. An approved plan answers the
  prompt tool with `updatedPermissions: [{ type: 'setMode', mode, destination: 'session' }]` (`planExitMode`): the
  chat's mode when it is not Plan; when the chat itself is in Plan, the mode it had before Plan (remembered in this
  process, so a restart forgets it), else Ask (Claude Code's `default`, where its own plan exit falls back to); the
  chat takes the same mode. Before, the answer set no mode, so a run started in Plan fell to `default` and asked about
  every action whatever the chat said. Proofs: `server/features/engines/claude-permission-mode.test.ts`,
  `server/features/sessions/claude-code-live-mode.test.ts`.

- **The choice**: per project and person, `PUT /v1/ai-claude-accounts/:projectId/sessions` (`useForSessions`, accounts
  migration 0004; default on when an account resolves). Off, or no account: this app's own agent, billed to the API
  pools, unchanged. The session header's Runs on says which (`CodeSessionRunsOn.engine`).
- **The chat's own account** (2026-11-29): beside
  the chat's Harness menu, while it runs on Claude Code, the person may pick another of their Claude accounts for that
  chat alone (`updateCodeSession { claudeAccountId }`, sessions migration 0021; the list is
  `getCodeSessionClaudeAccounts`, `accounts/claude-chat.ts` › `chatAccountChoices`): their own subscriptions, then
  their own Anthropic API keys (2026-12-09; a key's run gets it as `ANTHROPIC_API_KEY` in its environment only,
  scrubbed from what it prints). No pick: the project's account, as before. A turn reads the pick when it
  starts (`chatEngineFor`; one no longer allowed refuses the turn naming it), runs as it (`EngineRunRequest.account`),
  and so does its crew. The conversation goes with it (`sessions/claude-account-carry.ts` › `resumePlan`): the one
  the chat ran LAST is copied into the new account's folder with what Claude Code keeps beside it (its subagents' and
  tool-result files, file history, to-do lists), never moved, so switching back carries the newer one back. The new
  account's resume id is recorded before the copy takes its name, so the transcript reader never takes it for a new
  session (2026-12-01; `sessions/claude-duplicate-repair.ts` folds the duplicates the old order made, once). One that
  cannot be copied, or that Claude Code will not resume under the new account (2.1.330 refuses an organisation's
  conversation under another), starts a fresh conversation with the handoff and says so in the reply. An account out
  of usage ends the reply `model_unavailable`, and the reply offers.
  Proof: `sessions/verify-chat-claude-account.test.ts`, `sessions/verify-claude-carry-one-chat.test.ts`,
  `accounts/claude-chat.test.ts`.
- **Strict**: a revoked account refuses the turn; a run that fails because the account is signed out or at its usage
  limit fails with that said plainly (`plainEngineError`); nothing moves to the API. A session placed on a peer or an
  SSH machine, or whose tools run on the person's machine, keeps its placement.
- **This app's tools** reach the run as a second MCP server (`engines/tools-bridge.ts`): 127.0.0.1, a random port, a
  bearer token only that run's MCP config carries, closed with the turn, bound to the session's person. It serves
  every tool of the `/mcp` catalogue (`mcp/catalogue.ts`, below): a write runs as `/mcp` runs it (`mcp/writes.ts` ›
  `runWrite`, audited `mcp.write`) after Claude Code's own prompt (the gate), and a write `/mcp` asks the person about
  (`wipe_worktree`) is asked as one more card in the session whatever its mode (`mcp.<tool>`, allow once or deny); a
  run with no card to show refuses it.
- **What arrives between steps** (2026-11-29): a reply's run carries two HTTP hooks in its `--settings`
  (`PostToolUse` after every tool, `UserPromptSubmit` when it takes a message) to the same bridge at `/hooks`, the
  bearer token interpolated from the run's environment (`engines/claude-code.ts` › `deliveryHooks`). Each answer's
  `additionalContext` is the session's step-boundary delivery, what a turn of this app's agent gets there: room
  posts in their `<room_post>` envelope, messages from other agents, test results, "main moved"
  (`EngineRunTools.delivery`). Claude Code reads it as context; a peer is never written to its stdin. A crew member's
  run has no inbox and no hooks. See [git and lanes › Several sessions](../architecture/git-and-lanes.md).
- **This app's agent tools too** (2026-11-22; `sessions/engine-run-tools.ts`):
  every tool a turn of this app's agent is offered in that session, built from the same runtime and ports a reply
  gets (`sessions/service.ts` › `engineRunToolsFor`, `AgentRuntime.offeredTools`): the swarm (`list_swarm`, its
  work, `run_on_swarm_machine`, `move_session_to_peer`), the room and agents, lanes, the machines (`list_machines`,
  `run_on_machine`, with each machine's notes) and `screenshot_page` (with `screen: true`, the screen of a worker or
  AutoHUB agent the session holds a lease on, as an MCP image block), the crew (`start_subagent`,
  `wait_for_subagent`: its members run as Claude Code on the same account, `sessions/crew-on-claude-code.ts`, unless
  the run names their model (parent by request, below), and are lent these tools as a crew member is), tests and
  test runs, matrices, previews, imports, the plugin stage, SSH
  targets, schedules, written tools, skills, knowledge bases, MCP servers, routing stats, secrets (names only), the
  layout tools, capability gaps and `ask_later`, whatever of those this app runs. Not lent: what Claude Code does
  itself (`files`, `shell`, `git`, `web`, `todo`, `notebooks`, `images`), `ask_user` (it parks this app's loop;
  `ask_human` is lent), the plan tools (they hold this app's loop to a plan Claude Code's own edits never pass),
  `co-edit` (Claude Code's Edit writes the file itself), `checks` (this app's reviewer budget), the instruction
  reader and `find_tools`; each reason is kept beside the list (`CLAUDE_CODE_DOES_ITSELF`, `NOT_LENT`). A name the
  `/mcp` catalogue lends already is not lent twice. Each call goes through this app's own gate (`runTool`, the loop's
  tool step: its schema, `prepare`, the plan and cross-machine checks, then `decide` under the session's mode as it is
  now): a read runs, Plan refuses an action, Auto-edit runs edits and asks for the rest, Ask asks, Bypass runs; "asks"
  is a card in the session (allow once or deny), and Auto asks the person too, since a run on a Claude account calls
  no reviewer model on the API pools (`TurnWiring.reviewer: false`; the card leaves out the gate's "no reviewer"
  reason, `NO_REVIEWER`). A host-gated tool asks back through the run's own tool host, answered by the same gate
  (`answerHost`); a tool whose call never reaches the host says so per call (`AgentTool.gatedByOf`): `screenshot_page`
  with `screen: true` is captured through the session's lease by the server, so the runtime's gate decides it as an
  `execute` action (a card in Ask and Auto-edit, like a command on that machine), in native sessions too. The run's
  runtime has the project's harness (`harnessFilesFor`), so a lent action is held to the session's open plan and the
  accepted invariants, and the runtime's allow/deny rules (`AgentRuntime.rules`). These tools are pre-allowed to
  Claude Code (`--allowedTools`, `BridgedTool.gatesItself`), so nothing is asked twice; the bridge refuses two tools
  of one name (`ToolsBridge.open`). A crew member's run asks its cards labelled with who asked (never runs them
  unasked). The lent tools Claude Code has one of its own beside (the crew, `lsp`, `schedule`, skills) open their
  description with whose they are (`LENT_NOTES`). Proof: `sessions/verify-claude-code-native-tools.test.ts` (8
  checks) and its `-mutants.sh` (9 mutants).
- **Parent by request from Claude Code** (A5.64, 2026-11-23; `sessions/claude-parent.ts`):
  no switch, the person just asks. Where the person has models to name from (`sessions/worker-models.ts` ›
  `workerToolsFor`, A5.59, given to the reply's crew as to a native reply's), the reply's own Claude Code run is
  lent `start_subagent` with `model` and `escalate`, and `message_subagent`, and is told the parent-by-request pointer
  after its memory and instructions (`EngineRunTools.prompt`, `withRunPrompt`): the `parent-by-request` skill's own
  description and that the workers and the procedure are this app's (its lent `use_skill` loads the one built-in
  procedure, or a project's or organisation's own version of it, so there is no second copy here). On a person's plain
  request for a worker, or their `/parent-by-request`, a line after their words names the worker and says to load the
  procedure first (`parentRequestFor`, `withParentRequest`; a `/parent-by-request` message is reworded so Claude Code
  never takes it for its own command). A worker it names runs on this app's own agent on
  that model, never on the Claude account (`crew-on-claude-code.ts`, `parentDecides`) and never moved by the ladder,
  in the session's tree, its mode never above the session's and its actions the session's cards; its card shows the
  model, the words asked, its rounds, its escalation with the reason and the session's worker spend against the
  parent alone, priced at the model the run says it runs on (Claude Code's `init`, else the person's pick:
  `claudeParentModelId`, passed to the crew as `parentModelId` because the run's own calls go through the account,
  never the crew's meter). A crew member's run has no crew of its own, so it is lent none of this and told nothing;
  a named worker is offered none of the tools that direct workers (`AgentTool.offeredTo`), so only its parent starts,
  follows up or escalates workers. Frontier holds to the chart on every road: a Frontier model named outright opens
  only when the person's own message names it (`personAskedFor`, the `person` way in), an escalation as the chart
  says, and a worker on Frontier stops at the session's Frontier calls at every call (`budget.frontier`), not only
  when it was admitted. Workers share the session's tree (no lanes), so the pointer runs them in parallel only on
  different files. Proof: `sessions/verify-claude-code-parent.test.ts` (5 checks; the stand-in loads the skill through the lent
  `use_skill` when the app's line asks) and its `-mutants.sh` (8 mutants),
  with `agent-runtime/src/subagents/parent-decides.test.ts` for the Frontier and worker-tool rules.
- **Which agent runs a worker** (2026-11-29; `agent-runtime/src/subagents/harness.ts`):
  `start_subagent`'s `harness`, independent of `model`. `cuck-code` runs it on this app's own agent, never the Claude
  account (`crew-on-claude-code.ts` reads `SubagentSpec.harness`): on `model`, else the project's default worker model
  (Project settings, `settings.defaultWorkerModel`, read per start by `worker-models.ts` › `defaultWorkerModelOf`; one
  that cannot run is refused in words), else the ladder's pick. `claude-code` runs it as Claude Code on the project's
  account, on `model` when Claude Code takes it (refused otherwise, and without an account). Omitted: as before. The
  lent description (`LENT_NOTES`), the pointer (`CLAUDE_PARENT_POINTER`) and `list_models` (it marks the default) say
  so. Proof: `sessions/verify-worker-harness.test.ts` (5 checks) and `subagents/harness.test.ts`.
- **What a turn carries** (2026-11-22, `sessions/claude-turn.ts`): the notes recalled for the message (the
  per-turn retrieval this app's agent gets) and, on a fresh Claude Code session (no `--resume`), the session's opening
  sections (the project documents with the last handoff, a takeover, a chat's own sections), as a preamble of the
  message wrapped as background (`<turn-context …>`, at most 24,000 characters), never `--append-system-prompt`, whose
  per-turn change would invalidate Claude Code's prompt cache for the whole conversation. The saved turn keeps the
  person's words alone. A chat message's attached files are written to `<engine-files>/<session>/<turn>` in the app's
  own folder beside WORKTREES_ROOT (`sessions/engine-files.ts`; owner-only, never under PROJECTS_ROOT or inside a
  checkout), given with `--add-dir`, and removed with their session (a deleted project) or chat; a folder that cannot
  be made leaves the turn running without them. A picture also goes as an image content block of the stream-JSON
  message only when the API certainly takes it (`sessions/engine-images.ts`: PNG, JPEG, GIF or WebP by its own leading
  bytes, matching its declared type, at most 5,000,000 base64 characters (~3.75 MB raw), each side at most 8,000 px);
  otherwise it is a file path only, since a refused block stays in Claude Code's history and would fail every later
  `--resume` turn. Nothing is resized. A model the message names goes to `--model` as one
  of Claude Code's aliases (`CLAUDE_CODE_MODELS`) or a `claude-…` id; another vendor's model runs Claude Code's default.
- **How a turn ends**: like a turn of this app's agent (`hosting.turnEnded`): the project's handoff (its last words and
  the files Claude Code's `Edit`/`Write` changed; kept when the run wrote its own with `update_project_document`), the
  turn's insights where activity recording runs, and the memory learner queued. A terminal's turns read in
  (`sessions/claude-transcripts.ts`) write the handoff too, but only when they are the newest: read in after the fact
  and in any order, a transcript whose last turn ended before the current handoff's session was last active (or before
  a person's later edit) keeps that handoff (`SessionEnd.order`). The learner itself never runs on a Claude account:
  this app's own API calls ask the pool chooser with `apiCallsOnly` (`accounts/billing.ts`, and OpenCode's key
  through `billedTo`), which skips a `claude-subscription` account before its empty credential is opened (A0.7). The
  chooser stays neutral for everything else: Billed to and a paired peer's leased Claude Code run
  (`swarm/engines-host.ts`) still name the subscription at the pool's head.
- **Engine on the session's read**: `GET /v1/code/sessions/:sessionId` answers `engine` (`CodeSession.engine`, the same
  `CodeSessionEngine` as Runs on): `{ kind: 'claude-code', account: { id, label }, models? }` while its turns run on
  Claude Code, else `agent` or `refused`. The Code composer offers those models and no Auto, and says. `models` is optional on the wire (a server older than the field omits it); a client then offers
  `CLAUDE_CODE_MODELS`.
- **Signing in from the page**: `POST /v1/ai-claude-sign-ins/:accountId/terminals` opens a terminal on the server's
  machine that runs only `claude auth login --claudeai` (or `auth logout`) under the account's folder
  (`accounts/claude-terminal.ts`, a TTY through script(1) where there is one, 1000 columns wide so Ink prints the
  link on one line). When the page's terminal (the fallback) is shown, the TTY takes its size: script(1)'s shell
  writes its device name (`tty`) to a private temp file, and `stty -F` sets the size from outside, so the kernel tells
  Claude Code (SIGWINCH) and Ink draws at the terminal's real width (a pipe carries no window size; the size the
  terminal settles on, 300 ms without a change, is the one applied). Linux only; elsewhere the size stays the one set
  at the start. The badge is then Claude Code's own `auth status`.
- **The sign-in proxy** (2026-11-24): while it runs, its output is also drawn on a
  small line screen (`accounts/claude-sign-in-screen.ts`: escapes removed, Ink's cursor-up/erase redraws applied, an
  OSC 8 target kept, a link the program wrapped joined back, a sequence or link cut across writes held until whole).
  A wrapped link is joined only from a row filled to the terminal's width (or to a box's right border that continues
  on the next row), with box-drawing borders and padding stripped; the latest OAuth link wins (an OSC 8 target over
  printed text, and a clear of the screen forgets old targets), and a piece of the current link never replaces it.
  `GET …/terminals/:terminalId` answers its stage (`starting`, `waiting-for-code`, `checking`, `signed-in`,
  `signed-out`, `failed`, or `unreadable` after a minute with no link or no answer to the code, which sends the
  person to the terminal; it moves on when the screen does), the link (an Anthropic OAuth page wins over any other
  https link) and the last six plain lines with any echoed code cut (masked from the first typed character). Reading
  it changes nothing: a after success is pressed from the output itself. Before a code, only
  a line that says the sign-in succeeded ("Login successful"), after the last prompt, or exit 0 counts as signed in.
  The held sign-ins are per person (at most 8; their own ended ones go first), let go of when closed and two minutes
  after the program ends; an ended screen keeps only its answer (its rows and log, which may hold the echoed code, are
  dropped). `POST …/terminals/:terminalId/code` takes the code pasted in the card (trimmed, 4 to
  2,048 of `A-Za-z0-9-._~#=+/:`, refused unless the terminal is the caller's and waiting for a code) and types it
  into the program's stdin one character per write, then `\r` alone 150 ms later (Ink takes Enter only as a chunk that
  is exactly `\r`; Claude Code 2.1.105–2.1.107 dropped pastes at this prompt but took typed keys). The code is never
  logged, stored, replayed (no Idempotency-Key) or echoed in an error; the success and failure words are read only
  from what follows it. The card fetches the progress when the terminal prints and on a 1–8 s backing-off poll while
  it runs, so a stream that never opens still moves it on; the terminal stays as a collapsed fallback. The real
  binary's exact wording was not available (never run here): the patterns are the ones reported publicly.
- **Installed?** `GET /v1/ai-claude-code` (`claude --version`, also logged at start); missing: the turn is refused.

## Ultrareview on a Claude Code session

A session that runs on Claude Code here (not the agent, a peer's engine, an SSH machine or a projectless chat) can
start Claude Code's Ultrareview (2026-11-28): `POST /v1/code/sessions/:sessionId/ultrareview` with an optional
`target` (a PR number on github.com, or a base branch, tag or commit; none: the branch against its default branch),
`GET` the same path for the latest review (`server/features/sessions/ultrareview.ts`). The server runs
`claude ultrareview [target] --json --trust-workspace --no-post --timeout 45` in the project's folder, signed in as
the turns are (`engineEnv`: the account's own folder and home, nothing of the host's credentials), spawned without a
shell (the target is one argument, refused unless it is a PR number or a strict ref, by the schema and the service).
It takes 5 to 15 minutes, so it is background work of the process, never the job queue (a retried job would start a
second billed review); its row (`code_ultrareviews`) is the state: `running`, then `done` with the printed `bugs.json`
(read defensively by `ultrareview-findings.ts`) or `failed` with its exit code, the reason and its stderr tail, all
scrubbed. Refused while a turn runs, while a review runs (one per session), for an API-key account (Ultrareview needs a
claude.ai subscription), for Claude Code older than 2.1.309, and where the project blocks Claude Code. A deleted
project or session stops it; a restart fails a review still running ("the server restarted"); closing the app stops
it. Each account has 3 free runs, then $5 to $25 each from its usage credits: the composer's dialog says so before the
person's Start, which is their consent. The stand-in `claude` answers `ultrareview` without any network.

## Claude Code and this app, one workspace

2026-11-20: switching between this app and the `claude` CLI, and an orchestrating agent may.

- **One memory.** Every engine run starts with the person's fixed block (pinned notes, working style, the project's
  summary, the workspace brief, one line per machine) as `--append-system-prompt` (`sessions/claude-context.ts`), and
  its MCP server lends the memory tools beside the machines (`sessions/claude-tools.ts`): `recall_memory`,
  `remember`, `correct`, `forget`, `read_project_document`, `update_project_document`, `list_sessions`,
  `read_session`. They are the same tool objects `/mcp` serves (`mcp/tools/`; writes under the new `code.memory`
  scope), run as the session's person through a connection that reaches only the session's project (but `list_sessions`
  and `read_session` reach the person's sessions in every project the session reaches, 2026-11-30:
  [coordination](../architecture/coordination.md#messages-to-any-of-the-persons-sessions)). A plain `claude`
  in a project's folder gets the same: `<command> claude setup` (and every `<command> claude`) writes the project
  folder's `.claude/settings.local.json` `SessionStart` hook (`<command> claude hook session-start`, answering
  `GET /v1/code/projects/:projectId/claude-context` as hook output) and `.mcp.json` (`<command> mcp`). The hooks name
  the person's own project id, so they never go in the shared `.claude/settings.json` a repository commits: git is
  made to ignore the local file through the checkout's `info/exclude` when it does not already (never `.gitignore`),
  and hooks an older setup put in `.claude/settings.json` are taken out of it (only this app's own commands). A local
  settings file git TRACKS is refused (an exclude line does nothing for it): nothing is written there, `setup` says why
  and exits 2, `--untrack` runs `git rm --cached` on that one file and adds the exclude line (the person commits the
  removal); a tracked `.mcp.json` is refused the same way when the entry would name the project (`--untrack` or
  `--no-mcp`), and `<command> claude` itself then starts without the hooks and says so. The
  person's home configuration is never written. An engine run carries `<PREFIX>_ENGINE_RUN=1`, so the hook stays silent there.
- **Transcripts both ways.** On this computer `<command> claude` starts Claude Code in the account folder the app's
  runs use (`GET /v1/ai-claude-accounts/:projectId/launch`; `ClaudeSignInState.configFolder` for sign-in and status),
  so they share one sign-in and one set of sessions. Every few seconds (and on `POST …/claude-code-sessions/sync`) the
  app reads the transcripts under each of the person's Claude account folders (`sessions/claude-transcripts.ts`,
  `engine_claude_transcripts`, engines migration 0003): a file whose working folder is inside a project becomes a
  session of it (text, tool names and targets, outputs cut to 2,000 characters), read turn by turn as each finishes,
  idempotently, and each finished turn queues the memory learner like any session (its exclusion rules apply). An
  engine run's own file is marked read after each turn, so only a terminal's later turns are read into that session.
  A file whose Claude Code session id is already a session's under ANY of the person's accounts is that session's.
  `~/.claude` is never read here (`<command> transfer` is the one-off for that).
- **Linked folders, subfolders and worktrees** (cc/areas-link, 2026-11-21: a monorepo stays ONE project). One
  resolver answers everywhere (`@cuckcode/agent-runtime/areas` ›
  `resolveFolderLink`; the CLI's `link.ts`, the server's `sessions/claude-links.ts`): a link on this very folder (a
  promoted area's link wins here), else the nearest linked folder above it (the rest is the focus; a link above the
  folder's own git checkout does not count), else the folder's place in its worktree's MAIN checkout
  (`git rev-parse --git-common-dir`). Nothing answers: `<command>` asks before it makes a project (headless, a folder
  git puts in another checkout is refused), and `<command> claude` says so. Links live on this machine (the sessions
  file) and on the server (`code_folder_links`, engines migration 0004; `GET /v1/code/folder-links`,
  `PUT /v1/code/projects/:projectId/folder-links`). `<command> claude setup` writes the hooks and `.mcp.json` at the
  git checkout's top (`--at <dir>`, or every `git worktree list` folder with `--worktrees`), each naming the project
  (`--project <id>`; an old entry naming none is upgraded). The `SessionStart` and `SessionEnd` hooks register the
  run's transcript (`POST /v1/code/projects/:projectId/claude-transcripts`: engine session id, transcript path, cwd,
  focus), and the sync reads exactly those files first (`origin: registered`, the session made with the focus and its
  confirmed area): that is how a plain `claude` in a subfolder or a worktree reaches the app, by consent per project,
  never by a scan of a home folder. An unregistered file under an account folder resolves its cwd the same way; an
  `unmatched` one keeps its cwd and is looked at again whenever the links or projects change (read again from byte 0
  when it matches). `<command> mcp --project <id>` sends the project and the cwd's focus as headers, so `remember`,
  `recall_memory` (fenced to the project, as an engine run's is), `list_sessions` and the documents default to it.
- **Engine parity.** An engine run's `--append-system-prompt` carries, beside the memory block, the working policy,
  the project's `<app folder>/rules/**` (a rule with `paths:` frontmatter only named with its paths) and `AGENTS.md`
  when the repo has no `CLAUDE.md` (`engineInstructionsText`). CLAUDE.md, nested CLAUDE.md files, CLAUDE.local.md and
  `.claude/rules` are never repeated: Claude Code loads them itself. A file over its share there is given as its always
  sections, its start and a heading index (D15), and the marker tells the run to read a section with its file tool
  from the line the index gives.
- **Switching.** A session's Claude Code side is on Runs on (`CodeSessionRunsOn.claudeCode`): where it started and
  "Continue in terminal", the exact `<command> claude --resume <session>`, which reopens that very Claude Code session
  under the account's folder, in the folder it ran in when that still exists and resolves to the project, else in the
  project's folder (`GET /v1/code/sessions/:sessionId/claude-code`, its `cwd`; never as another
  account). A terminal's session continues here by sending a message: its Claude Code id is kept like an engine run's,
  so the next turn resumes it.
- **Terminal mode** (2026-11-29: use Claude Code directly in the terminal while the UI proxy improves). The
  chat header's Terminal switch (`POST`/`DELETE /v1/code/sessions/:sessionId/terminal`, `sessions/terminal/`) opens a
  server session in its harness's own terminal on this machine, swapped in for the chat. A Claude Code session runs
  the real interactive `claude` (`--resume <its Claude Code session>`, or `--session-id <new id>` recorded at once for
  one that has none) as its current account, in the folder that session ran in, with its mode, model, effort and
  Ultracode, this app's `/mcp` tools over a loopback server of its own, the memory block and the handoff, the
  engine-run marker and `DISABLE_AUTOUPDATER=1`. A Cuck Code session runs this app's CLI resumed on it, attached to
  this engine (`--server local`), where its bundle is on this machine and the app folder's engine is this process; the
  CLI's messages carry the terminal's writer secret (`x-session-writer`, from `<PREFIX>_SESSION_WRITER`), it keeps the
  session's mode, shows its history first and answers the server's approval cards in the terminal.
  One writer: while the terminal runs, a message (`session_in_terminal`, 409) and a change of harness are refused, and
  opening is refused while a reply runs; it is not a live turn, so the transcript reader keeps reading what it writes
  (every few seconds, then once more after the program exits, its last turn taken as it is) before the session takes
  messages again. Turns read from Claude Code's own transcript are marked seen (`markSeenThrough`), so they are never
  handed to Claude Code again as unseen.
- **Crew on Claude Code.** When this app's agent answers (the project's sessions are set to the agent, or the account
  ran out and the project continues on the API), the subagents it starts run as Claude Code engine runs on the
  project's account (`sessions/crew-on-claude-code.ts`): their steps on their crew cards, their prompts as the
  session's cards, their final words back to the orchestrator, their cost under the subagent's ledger context.
- **When the account runs out** (`whenOut` on the assignment, accounts migration 0005, set in Settings): Claude Code's
  own signals (a rejected `rate_limit_event`, or a failed result saying the usage limit was reached,
  `engines/claude-stream.ts`) mark the account limited until it resets (an hour when it does not say). `stop` (the
  default) stops and says so; `extra-usage` keeps running the binary (the account's own extra usage) and says so if
  that did not cover it; `api` runs the waiting subagent on this app's agent at once and sends the session's next
  turns there with, until the reset. Never another Claude account.

## The launcher

`<command> claude [--project <id>] [-- <claude options>]` resolves the project (the flag, or the project the folder
is linked to; it never creates one), asks the server for the person's Claude account in it (`getClaudeAccount`),
and starts Claude Code with `CLAUDE_CONFIG_DIR` set to that account's own folder: on this computer the app's own
(above), on another server's the CLI's own config folder. Every other way to sign in (an API key, a long-lived token,
another config folder, another vendor) is removed from its environment. No assignment: exit 4, and Claude Code is not
started. The first launch signs in through Claude Code's own flow; every later one is already signed in.
`--resume <session>`, `setup` and `hook session-start` are the switching commands above.

## Chat harnesses: one list, Convert harness, OpenCode, Codex

2026-11-29: Codex and OpenCode beside Claude Code, and, never a button per harness. The contract is `src/api/contract/chat-harnesses.ts` (its header is the
contract the Codex lane builds against); the server half is `server/features/chat-harnesses/registry.ts`.

- **One list** (`listChatHarnesses`): this app's agent and Claude Code are built in; every other harness is ONE
  `ChatHarnessRuntime` registered there (describe, the account a turn runs as, the turn, its terminal sign-in), and an
  id with none answers `not-built`. The chat's Harness menu, Convert harness, the model menu and Settings › Harnesses
  read it, so a harness added later shows up in all of them.
- **A chat's harness** is `agent_sessions.harness` (sessions 0022: `opencode`, `codex`) beside `claude_code`;
  `setCodeSessionRunsOn({ harness })` writes one and clears the other, refusing a harness that cannot answer here with
  its own reason, at once, mid-reply too. A turn of a chat on a registered harness goes to its `startTurn`
  (`sessions/service.ts`); its conversation per account is `engine_harness_sessions`.
- **OpenCode** (`chat-harnesses/opencode/`): the person's key accounts of `anthropic`, `openai-compatible`,
  `fireworks`, `local`, `ollama` (the environment's keys too; a local server needs no key), the catalogue models they
  serve, and the turn: `opencode serve` with its data, state and cache in the account's own folder
  (`<engine-accounts>/<org>/<account>/opencode`, so it resumes), Anthropic through its own provider and every other
  account as one OpenAI-compatible provider at the account's base URL (`{env:…}` names only, never a key in the
  config), the handoff with its own seen mark, a model call that ended asking for tools not ending the turn.
- **A chat's own API accounts, per platform** (2026-12-09; `getCodeSessionAccountPicks`, `updateCodeSession
{ accountPick }`, sessions 0024, `sessions/account-picks.ts`): on OpenCode the person ticks one account per platform
  (the runtime's `pickableAccounts`); with any, `describe` and `accountFor` see only those (`pickedRows`), so the
  chat's model list is theirs and each run's provider gets that key alone. On this app's agent a platform with two or
  more keys offers the same choice, and the billing router pays that platform's models with the pick alone
  (`accounts/session-picks.ts`: one that is held parks, never another key). No pick: as before.
- **Sign-in, generic**: `…ChatHarnessSignIn…` take the harness id; Claude Code's is its terminal
  (`accounts/claude-terminal.ts`), another's its runtime's `signInTerminal`. The page's card
  (`src/app/ai-accounts/claude/SignIn*.tsx`) names the harness and its provider, so Codex adds a server side only.
- **Importing** (`listHarnessImportSources`, `{ kind: 'harness' }` imports): an app's `HarnessImportProvider` lists its
  projects on this machine, names each one's folder (read in place), and gives its chats, instruction files and config
  as a transfer bundle; after the copy (`imports/harness-source.ts`) the Claude Code transfer's own writer applies it,
  so the chats are the project's history, the instructions rules, the config documents, and "Continue in OpenCode"
  starts a session over them on that harness. OpenCode's storage is `opencode.db` (`OPENCODE_DATA_DIR`), or with
  none the JSON files it kept before (`storage/`, `chat-harnesses/opencode/files-store.ts`), read only;
  Codex's is its rollouts under `CODEX_DATA_DIR` (`~/.codex` by default), read only (`chat-harnesses/codex/import.ts`).
  The page's one entry is Import › Import from other harness (the Code tab's one dialog):
  Claude Code (its own transfer, `?import=claude`), then every listed source, each starting one `harness` import.
  A chat comes in the Claude Code transfer's form (words, and tools by name); what has words but no such shape
  (Codex's `compacted` summary, OpenCode's compaction summaries and subagent or shell results, or an item type the
  reader does not know) comes as marked plain text, never dropped; thinking, tool inputs and outputs and the app's own
  context stay behind, as Claude Code's do.
- **Codex** (`chat-harnesses/codex/`, registered from `codex/harness.ts`): the person's ChatGPT plans
  (`chatgpt-subscription`, signed in by Codex's own `codex login --device-auth` through the proxied terminal, the card
  showing the link and the one-time code) and OpenAI keys, Codex's own model list, and the turn on `codex app-server`
  in the account's own `CODEX_HOME`, its thread kept in `engine_harness_sessions` and resumed on the same account.
- **The Chat tab** (2026-11-30): an assistant chat's agent session takes the same menus
  (`src/app/code/harness`, shared with the Code tab); `startConversationAgent` starts the session before its first
  reply so the pick applies to that reply. A projectless chat on any harness works in its own private folder
  (`chatFolderOf`), never the server's or a project's.
- **Mid-turn messages**: `startTurn` answers `HarnessTurnStarted`; a harness that takes them as they come (Codex, by
  `turn/steer` once its turn has started) gives a `steer`, which the sessions dispatch attaches to the running reply
  (`sessions/steers.ts`) as Claude Code's stdin is. One that gives none (OpenCode) has them carried to the next turn.

## Proofs

| Proof                                                                       | What it shows, each check with a mutant it catches                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `server/features/engines/verify-engines.test.ts`                            | Both engines: messages both ways (mutant: a deaf relay), the prompt as a card with its answer reaching the engine (no hook / allow-all), the reported cost on the ledger (a measured row)                                                                                                                                                                                                                                                                                                                      |
| `server/features/engines/verify-ai-accounts-subscription.test.ts`           | Runs only as the assigned account (first match), unassigned refused (fallback), isolated folders and environment (shared folder, inherited env), no secret anywhere (no redaction), rollover not available (a moving rollover)                                                                                                                                                                                                                                                                                 |
| `server/features/sessions/verify-sessions-on-claude-code.test.ts`           | Through the real server: a session runs on Claude Code as the project's account (text, card, ledger, Runs on), no account runs in-hub, signed out said plainly, the per-project choice, the app's tools over MCP, and turns at the same time on two accounts and on one account from two projects; fails on the base before this                                                                                                                                                                               |
| `server/features/sessions/verify-claude-bridge.test.ts`                     | Through the real server: the memory block and tools in an engine run, a remember landing as a note, a terminal's transcript as a session (read once, learned from), sessions read over MCP and refused across projects, resume and Continue here, crew on the account, and the stop / API waterfall, never another account; fails on the base before this                                                                                                                                                      |
| `server/features/sessions/verify-claude-code-continuity.test.ts`            | Through the real server: a recalled (unpinned) note reaches the turn, the handoff written after a Claude Code turn and a terminal's turns (the newer kept, read in either order) and read by the next session's first turn, every `/mcp` tool lent with `wipe_worktree` asked first, a chat's picture as an image block (a 4.5 MB one a file only) and files outside the project with `--add-dir`, the engine on the session's read (eight mutants)                                                            |
| `server/features/sessions/verify-claude-code-parent.test.ts`                | Through the real server and the stand-in claude: the reply's run lent the worker tools and told the pointer, a crew member's run neither (mutants: a member crewed, no pointer, no resolver); plain words start a native worker on the named model with no ladder call, a correction round and one escalation with its reason on the cards (a named worker on the account); ordinary words start none; near matches and a refused Frontier; Ask and Plan hold for the worker                                   |
| `server/features/sessions/verify-ultrareview.test.ts`                       | Through the real server and the stand-in claude: a start answers `running` and ends `done` with its findings, the CLI's arguments one by one with no shell, as the account only; refused off Claude Code, during a turn, during a review, for a bad target; a failure said with its exit code and stderr; a restart fails a running review; a deleted session or project stops it (mutants: `verify-ultrareview-mutants.sh`, six)                                                                              |
| `server/features/sessions/verify-several-sessions.test.ts`                  | Through the real server: a second chat works in the folder with the first and sees its uncommitted work (no lane), a lane only when asked (per chat, or the project's `chatLanes`) on this app's agent and on Claude Code (its file, `claude`'s cwd, its resume), kept up with main and merging itself back, Discard, a shared file's second writer told; another session's room post reaching a run between steps as hook context, once, never a user line; the brief of who else works there on both engines |
| `server/features/memory/learning/verify-learner-skips-subscription.test.ts` | The memory learner runs on the API key, never on a Claude subscription, whatever its place in the pool; Billed to and a peer's leased Claude Code run still name the subscription (mutants: `apiCallsOnly` not passed; the rule applied to every choice)                                                                                                                                                                                                                                                       |
| `packages/cli/src/claude/bridge.test.ts`                                    | `claude setup` (merges, once, a non-JSON file left alone), the hook's output and its silence in engine runs, `--resume` under the app's folder and never as another account                                                                                                                                                                                                                                                                                                                                    |
| `server/features/chat-harnesses/verify-opencode-harness.test.ts`            | Through the real server and the stand-in `opencode`: the list (OpenCode on the key account, Codex not installed in its world), a chat converted to OpenCode running its turn as the account in its own OpenCode folder with the account's base URL, Codex refused with why, an OpenCode project imported with its chats, instructions and config and continued on OpenCode, a gone folder and a revoked account refused (mutants: no turn dispatch, no import step)                                            |
| `packages/cli/src/claude/launcher.test.ts`                                  | The launcher: the assigned account's folder only (shared folder, inherited env), unassigned refused (fallback), and the real client path against the mock backend                                                                                                                                                                                                                                                                                                                                              |
| `server/features/engines/verify-codex.test.ts`                              | Codex through `startEngineRun` and the stand-in app-server: a turn, its thread and its tokens on the ledger (mutant: cached tokens lost), resume and a missing thread refused, the approval card (mutant: every card denied), Accept edits, isolation from the host's ~/.codex and keys (mutant: the host's environment passed), the modes, a usage limit marking the account out (control: an ordinary error), a key never shown (mutant: redaction off), lent MCP tools, steering                            |
| `server/features/engines/verify-codex-real.test.ts`                         | The same adapter against the REAL `codex` (CODEX_REAL_BINARY; skipped without it) with a stand-in Responses API: words and tokens, an approval allowed and denied (its file not written), resume with history, a lent MCP tool asked about and called, a usage limit, the rollout read                                                                                                                                                                                                                         |
| `server/features/chat-harnesses/verify-codex-harness.test.ts`               | Through the real server and the stand-in `codex`: the list (Codex on the signed-in ChatGPT plan) and the import source, a chat converted to Codex running its turn as the plan with its thread kept, converted away and back with the conversation carried resuming that thread, a mid-turn message steered into the running turn and heard there (mutant: the dispatch's attach removed), signed out refused and a message after the reply not steered                                                        |
| `server/features/chat-harnesses/codex/*.test.ts`                            | The Codex harness: its device-code sign-in through a proxied terminal, a chat turn (resume, out of usage, signed out), the turn's account, and a Codex project imported (chats, AGENTS.md and overrides, config without credentials) through the transfer's own writer                                                                                                                                                                                                                                         |

They run with scripted stand-in binaries (`server/features/engines/testing/`) and no vendor key. The real binaries
and a real subscription sign-in are checked when the engines ship on the workers (A4b.3) and the owner signs in.
