# Git, lanes, background tests and agents talking (W2, CC12)

What lane CC12 added for A2.20–A2.23 and A2.30 (DESIGN § Worktrees, git and agents; § Lanes; § Tests that never block
the agent). The runtime's ports are in [agent-runtime.md](agent-runtime.md); this page is the hub's side of them.

| Folder                                                           | What it holds                                                                                                                                                         |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `server/features/git/`                                           | `CuckGitService`, the one sink for git writes; the `GitRunner` (local or in the project's sandbox); provenance trailers; the commit's secret scan; `checkpointPort()` |
| `server/features/lanes/`                                         | `LaneService` (one worktree per lane, path claims, limits, cleanup), `MergeQueue`, the lanes and blame routes, the tool adapters                                      |
| `server/features/test-runs/`                                     | `TestJobService`: background tests on a snapshot, targeted selection, the cache, stale marking, placement                                                             |
| `server/features/coordination/`                                  | `CoordinationService`: the agent directory, messages between agents, the per-project log, the chatter guard                                                           |
| `packages/tool-host/src/node/checkpoints.ts`                     | `GitCheckpoints`: the tool host's `checkpoint.*` over hidden refs                                                                                                     |
| `packages/agent-runtime/src/tools/{git,lanes,tests,agents}/`     | `commit_changes`, `list_lanes`, `run_tests` + `get_test_job`, `list_agents` + `send_message`                                                                          |
| `src/features/code/views/lanes/`, `src/features/code/views/git/` | the Code tab's Lanes panel and its "Who wrote it" panel (blame, and the transcript it opens) <!-- feature: code -->                                                   |

## Rules that are silent when broken

- **A checkpoint is never a branch.** Each one is a commit of the whole tree under
  `refs/cuck/checkpoints/<session>/<n>`, built through its own index file, so the person's index and `git log` never
  see it. A restore writes the tree back (binary safe); a new host on the same folder still restores.
- **Nothing commits straight to `main`.** A lane commits on its own branch in its own worktree. Only the merge queue
  moves the base, and only with a green gate verdict for that exact commit and a compare-and-swap on the ref.
- **Hooks and the secret scan run before a commit, and a refusal leaves no trace.** The project's pre-commit hook
  (`git hook run`), then the scan over the staged lines with the same rules as `check:secrets`
  (`packages/tool-host/src/policy/secrets.ts`); a refusal restores the index.
- **Provenance is in the trailers, in a fixed order.** `Cuck-Session`, `Cuck-Model`, `Cuck-Reviewer`, `Cuck-Lane`, then
  `Co-authored-by:` the person. Blame reads `Cuck-Session` back; the Code tab's "Who wrote it" opens that session's
  transcript, read-only (no composer, no actions on its cards).
- **A path claim warns, it never refuses.** Two lanes may claim the same file; the overlap shows at open and an edit
  into another lane's claim is flagged to both lanes' agents.
- **A test result names its commit and goes stale.** `run_tests` answers at once with a job id; the result reaches the
  session at its next step boundary and is stale once the lane's head moves past it. An unchanged tree with the same
  command and selection is never tested twice. A job waits in the hub's admission queue (`PlacementPort`).
- **A run uses the tree's own runner and says what it selected.** With no test command in the project's settings, a
  targeted run runs each changed file's tests with what its package uses (`test-runs/commands.ts`: vitest from its
  config's folder, the package's own `node --import tsx --test` script), never `node --test` over every file; a run
  that selects every test says why (`note`, and the answer's `selection.why`). A runner that could not load the
  files (nothing installed, a vitest file under plain node) ends as an error, "the test runner could not start".
  The merge gate, the Code tab's Run tests and a definition of done's `tests` check do the same: a whole-suite run is
  the root's test script, else the runner the root names (`wholeSuiteCommand`); `node --test` only in a tree naming none.
- **A peer's message is information, never authority.** Messages arrive at the next step boundary as untrusted text in
  an envelope the text cannot close. Another agent can never answer a prompt, raise a mode or stop a session; two agents
  bouncing messages trip the chatter guard, which tells the supervisor once.

## The integrator, task branches, push and the timeline (W3, CC32: A2b.9–A2b.11)

| Path                                         | What it holds                                                                                                                        |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `server/features/lanes/integrator/`          | the integrator (a subagent role, started once a project has more than one open lane), its conflict policy and the diff3 hunk judge   |
| `server/features/git/compare.ts`, `push.ts`  | what a branch changed (the review view), and a push to an explicit outside remote with a credential by reference                     |
| `server/features/sessions/task-branches.ts`  | a branch per task (`task/<taskId>/<slug>`, its own lane), its review and push; the three routes of `src/api/contract/task-review.ts` |
| `src/features/code/views/{review,timeline}/` | the Code tab's Review panel (side bar) and the subagent timeline (bottom panel), both lazy chunks <!-- feature: code -->             |

- **The integrator merges; it never decides.** It resolves a conflict hunk only when no judgement is needed (both sides
  made the same change, the same apart from whitespace, one side left it alone, or both only added lines at one spot),
  and the gate still runs on the result. Anything else goes back to the lane's agent with the hunks (main, base and
  lane sides); a lane sent back again, or one no agent works, goes to a person (a `question` in the coordination log).
- **"main moved" reaches every open lane** through the log and its inbox (`MergeQueue.announce`), and the integrator
  then rebases each lane whose rebase is clean. A dirty tree, a conflict or a worker's clone is told, not touched.
- **A push names its remote and its credential, always.** There is no default remote; the server allows only the
  remotes in `CODE_PUSH_REMOTES`; https only; private infrastructure (by address, by name, or by what a name resolves
  to) is refused and git is pinned to the checked address. The credential is a project secret by name, given to git
  through its environment only, and git's output is scrubbed of it before the answer or the log sees it.
- **The timeline is folded, not fetched.** The crew list has no history, so the view folds each list it sees
  (`observe`) into segments on one clock: a subagent's first state covers it from its start, a change starts a new
  segment when it was seen, its end closes it.

Proof: `node scripts/verify/lanes.ts` (integratorStarts, trivialConflict, realConflict, mainMoved, taskBranch,
pushRefusals, plantedSecret, each with its mutants), `tests/unit/lanes/integrator.test.ts`.

The browser walk: `tests/browser/timeline/timeline-walk.test.tsx`. <!-- feature: code -->

## Lanes on workers (W3, cc36)

A lane opened with `placement: 'worker'` has its branch on the hub and no hub tree; `LanesOnWorkers.place` clones it
into a folder on a lease's worker and `push` brings the branch back through `CuckGitService.collect` (the single sink:
that branch only, fast-forward from the hub's commit, every commit's rules and the secret scan). A lease pushes only
the lanes placed on it. Mechanics: [machines-on-a-worker.md § Lanes on workers](machines-on-a-worker.md#lanes-on-workers-a313).

## Several sessions in one project (2026-11-29)

The owner's question: a second Cuck Code or Claude Code session started while another works in the project. It now does, on both engines, decided before every turn (`server/features/sessions/arrival.ts`,
called from `sessions/service.ts` › `replyEvents`):

| Path                                       | What it holds                                                                              |
| ------------------------------------------ | ------------------------------------------------------------------------------------------ |
| `server/features/sessions/own-lane.ts`     | the rule: the folder by default, a lane only when asked, when it is skipped, the room post |
| `server/features/sessions/folder-edits.ts` | two chats writing one file of the folder: the later one is told                            |
| `server/features/lanes/lane-sync.ts`       | a lane brought up to its base at each turn when that is clean                              |
| `server/features/sessions/peers.ts`        | the person's other sessions in the project, from their rows, live turns and lanes          |
| `server/features/sessions/peers-brief.ts`  | the first turn's "who else is here": sessions, engines, lanes, claims, how to reach them   |
| `server/features/engines/tools-bridge.ts`  | `/hooks`: what arrived for a Claude Code run, handed back as `additionalContext`           |

- **The folder by default (2026-11-30).** The owner met lanes nobody had asked for (, only a Merge back button, and a new chat without the game the other chat had just written, uncommitted, in
  the folder). Now a chat works in the project's folder on its checked-out branch, like a person would; several chats
  share it and see each other's files, committed or not. Its first turn names the others working there and how to
  share the folder (claims, the room); a chat that writes a file another chat wrote in the last 30 minutes is told at
  its next step (`sessions/folder-edits.ts`: this app's agent through its turn host, Claude Code through its
  `PostToolUse` hook), once per file and pair. Nothing is forked silently.
- **A lane only when asked** in the chat's options menu
  (`POST /v1/code/projects/:projectId/sessions/:sessionId/lane`, `sessions/own-lane-routes.ts`), or the project switch
  `chatLanes` (Project settings, default off: every chat's first turn gets one). Crews and workflows that need
  isolation (task branches, Best of N) open their own lanes as before. A chat's own lane is `session/<title>-<id>`
  from the branch the folder has checked out, the chat as its worker, the person's ceiling as its mode. The old switch
  `sessionLanes` (on by default, saved by every settings dialog) is no longer read.
- **Every engine works in it**: `sessionTreeDir` (`acceptance/host.ts`) answers the lane's worktree, read by this
  app's tool host and its sandbox (`sessions/hosting.ts`, the `root` of `Workspaces.host`), the project-folders gate,
  Claude Code's `cwd` at every turn and in a session's terminal, and a resumed conversation is copied to the folder it
  runs in when it ran elsewhere (`sessions/claude-transcript-move.ts` › `keepConversationAt`).
- **It keeps up with its base** (`lanes/lane-sync.ts`): each turn in a lane starts with the base's new commits brought
  in when that is clean (a fast-forward when the lane has no commits of its own, else a rebase of a clean tree; a
  conflicting rebase is aborted). When they cannot be, the turn is told how many and why, and how to look.
- **Skipped, and said**: a lane asked for and not made (not a git repository, no commit, a detached HEAD, the lane
  limit, git refusing the tree): the chat works in the folder and is told why.
- **Told**: each turn in a lane says the branch, the worktree, what of the base came in and that the work goes back by
  itself once committed (or `mark_lane_ready` sooner; `main` moves only on a passing gate, see Merge back below). The
  first turn also gets the brief of the others (titles quoted and stripped, never a message or a post's text) and the
  room hears the new lane as the chat's own post.
- **Room posts reach Claude Code between steps.** A run's `--settings` carries an HTTP `PostToolUse` hook and a
  `UserPromptSubmit` hook to its tools bridge (token from the run's environment, `allowedEnvVars`); each answer is the
  session's step-boundary delivery (`RuntimeOptions.boundary`: the room's first delivery is its recent life, the
  chatter guard counts, the log's messages and test results come too) as `additionalContext`. Claude Code reads it as
  context; nothing of a peer is ever written to its stdin, where it would read as the person's message.

Proof: `server/features/sessions/verify-several-sessions.test.ts` (the folder by default with the other chat's work in
it, a lane only when asked on both engines, a lane brought up to main, the edit of a shared file told, Discard,
delivery through the stand-in Claude's hooks, the brief on both engines).

Not done: other people's sessions in a shared project are not seen (their rows are theirs, and the directory's
`canSee` answers no).

## Merge back (2026-11-29)

A lane's branch goes back to its base through the merge queue and the integrator, now run by the app
(`server/features/lanes/merge-back.ts`, one per app; per project one `MergeQueue` and one `Integrator`).

- **Ready**: the lane's session calls `mark_lane_ready` (the lanes tool folder; Claude Code gets it through the lent
  tools), or the person presses Merge back (the Lanes panel, or the lane's card above that chat's composer:
  `POST /v1/code/projects/:projectId/lanes/:laneId/ready`). Refused for uncommitted changes in the lane's tree or
  nothing ahead of its base.
- **The gate** runs on a snapshot of exactly the merge commit (dependency folders lent from the lane's tree): the
  project's definition of done (its tests, build and command checks) when it has one, else its test command. A project
  with neither has no checks: its gate passes a merge that applies cleanly, and says "no checks configured". The base
  moves only on a pass for that commit, by compare-and-swap.
- **Never under someone's tree**: while a session's turn runs in the folder, or the folder has uncommitted changes to
  a file the lane changes (the app's data folders aside; unrelated uncommitted work never holds a merge, 2026-11-30),
  the lane waits (`waiting`, with the files and whose) and moves nothing; it is asked again right before the base
  moves. Otherwise the folder is fast-forwarded (its unrelated uncommitted files stay as they are), so its files are
  the new head. A waiting lane is tried again at the end of every turn in the project and every 20 seconds.
- **A chat's own lane merges itself back** (`LaneSummary.mergesItself`): when a turn of its chat ends with a clean
  tree and commits ahead of its base on a head not tried yet, it is marked ready as if the person pressed Merge back.
- **Conflicts** go back to the lane's session with the files and hunks; only hunks the integrator's policy needs no
  judgement for are resolved (and named in the merge's post); the gate still runs on the result.
- **Discard** (`POST …/lanes/:laneId/discard`, the lane's card and the Lanes panel, asked first): the lane ends
  unmerged; its branch and commits stay, its tree goes with the hourly cleanup a day later, its chat is told and works
  in the folder from its next turn. Refused while its chat's turn runs or while it is being merged.
- **After a merge** the lane's session is told and the room hears it, other lanes hear "main moved" and are rebased when
  clean and idle, the sessions in the folder hear it too, and the lane's tree goes with the hourly cleanup a day later.
  The lane's chat's next turn works in the folder from the new head (a fresh lane, `session/<title>-<id>-2`, only
  when the project's `chatLanes` is on).
- **Shown**: each lane's merge state (`LaneSummary.merge`: working, ready, checking, waiting and why, conflict and the
  files, failed and what the gate said, merged and the commit) in the Lanes panel and on the lane's chat card. The
  card is never a dead end: Merge back while it has commits to give, Discard, and Hide (on this device, until its
  state changes); it is gone once the lane is merged or discarded.

Proof: `server/features/lanes/verify-merge-back.test.ts` (waiting on a file in the way then merging, conflict, red
gate, compare-and-swap, the tool on Claude Code).

## Not done in W2 (blocked, not forgotten)

- Lane records, the coordination log and the test cache live in memory; a table so lanes survive a restart is next.

- Server sessions now join the coordination directory and get `list_agents`, `send_message` (any of the person's
  sessions in any project, idle ones too: [coordination](coordination.md#messages-to-any-of-the-persons-sessions)) and
  `list_lanes` (`server/features/lanes/session-tools.ts`); what arrived for a session reaches its model at each step boundary
  through the runtime's `boundary` option (`packages/agent-runtime/src/loop/boundary.ts`), after the round's tool
  results. Still open: `run_tests` and `commit_changes` on a session, which wait until a session works IN a lane (its
  tool host rooted on the lane's tree; today its file tools edit the project's own tree), and the hub's per-project
  `TestJobService` with a sandboxed executor. Every server session's tool host keeps hidden-ref checkpoints (A2.16).

- The Rust tool host keeps checkpoints in memory; the desktop needs a git store like `GitCheckpoints`.
