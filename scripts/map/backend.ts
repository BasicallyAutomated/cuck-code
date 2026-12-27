/**
 * What a real backend must do beyond answering the contract, per contract API: the recipe sections that list it.
 * `pnpm docs:gen` renders docs/map/backend.md; `pnpm check:docs` fails when a contract API (FEATURE_APIS) has no
 * entry here, or an entry names a recipe heading that does not exist.
 *
 * Each API is one of:
 *  - `checklists`: the recipe sections (`docs/recipes/<file>.md#<heading-anchor>`) that list the server's work;
 *  - `contractOnly`: plain storage behind the documented shapes; the general checklists cover it
 *    (docs/recipes/connect-a-real-backend.md, docs/recipes/verify-your-backend.md);
 *  - `gap`: server work no recipe lists yet — written down so it is not forgotten (docs/map/backend.md shows them).
 *
 * Keyed by the API's export name (`chatApi`). `pnpm new:feature` adds a `gap` line for a new API at the anchor (turn
 * it into `checklists` or `contractOnly` once the server side is written down); `pnpm feature:remove` deletes it.
 */

export type BackendCoverage =
  { readonly checklists: readonly string[] } | { readonly contractOnly: string } | { readonly gap: string };

/** The general checklists every backend follows. */
export const GENERAL_CHECKLISTS: readonly string[] = [
  'docs/recipes/connect-a-real-backend.md#checklist',
  'docs/recipes/verify-your-backend.md#backend-checklist-what-the-kit-expects-in-one-place',
];

export const BACKEND_CHECKLISTS: Readonly<Record<string, BackendCoverage>> = {
  chatApi: {
    checklists: [
      'docs/recipes/connect-a-real-backend.md#checklist',
      'docs/recipes/moderation-and-safety.md#backend-checklist',
    ],
  },
  settingsApi: { contractOnly: 'Per-account settings records: store and answer them.' },
  labApi: { checklists: ['docs/recipes/add-a-workbench-module.md#backend-checklist'] },
  mediaApi: {
    checklists: [
      'docs/recipes/connect-media-backends.md#media-files',
      'docs/recipes/connect-media-backends.md#permissions-and-native-apps',
    ],
  },
  notificationsApi: {
    checklists: [
      'docs/recipes/push-and-deep-links.md#backend-checklist',
      'docs/recipes/collaboration.md#backend-checklist',
    ],
  },
  auditApi: { contractOnly: 'The audit log the kept audit module serves (L.11: no screen in the local app).' },
  storageLimitsApi: {
    contractOnly: 'The storage limits the kept storage module serves (L.11: no screen in the local app).',
  },
  authApi: {
    contractOnly:
      'The session (getSession, answered by the engine’s local identity) and first-run onboarding (getOnboarding, completeOnboarding: the first caller through any door becomes the admin, once; server/features/auth/onboarding.ts), and the welcome inside AutoHUB (getHubWelcome, completeHubWelcome: an AutoHUB person new here makes a password-less account or links one by its password, never by email alone; server/features/app-link/hub-welcome.ts, accounts phase 4a). Self-hosted accounts return in phases (2026-12-01, reversing L.11’s “no accounts”).',
  },
  uploadsApi: { checklists: ['docs/recipes/connect-a-real-backend.md#checklist'] },
  realtimeApi: {
    checklists: ['docs/recipes/verify-your-backend.md#backend-checklist-what-the-kit-expects-in-one-place'],
  },
  filesApi: { checklists: ['docs/recipes/connect-workspace-backends.md#files'] },
  documentsApi: { gap: 'Its backend checklist was in the docs of a removed tab: write it down again.' },
  messagingApi: { checklists: ['docs/recipes/connect-workspace-backends.md#direct-and-group-messages'] },
  imagesApi: { checklists: ['docs/recipes/connect-media-backends.md#image-generation'] },
  voiceApi: { checklists: ['docs/recipes/connect-media-backends.md#voice-mode-speech-to-text-and-text-to-speech'] },
  callsApi: { checklists: ['docs/recipes/connect-media-backends.md#calls-a-media-server-sfu-and-turn'] },
  projectsApi: { checklists: ['docs/recipes/collaboration.md#backend-checklist'] },
  sharingApi: { checklists: ['docs/recipes/collaboration.md#backend-checklist'] },
  billingApi: { checklists: ['docs/recipes/connect-billing.md#backend-checklist'] },
  flagsApi: { checklists: ['docs/recipes/add-a-feature-flag.md#backend-checklist'] },
  appsApi: {
    checklists: [
      'docs/recipes/connect-app-hosting.md#backend-checklist-documents-and-versions',
      'docs/recipes/connect-app-hosting.md#backend-checklist-data-and-quotas',
      'docs/recipes/connect-app-hosting.md#backend-checklist-access-and-sharing',
      'docs/recipes/connect-app-hosting.md#backend-checklist-the-assistants-app-tools',
    ],
  },
  lifecycleApi: { checklists: ['docs/recipes/ship-desktop-updates.md#backend-checklist'] },
  agentsApi: {
    checklists: ['docs/recipes/connect-agent-backends.md#steps', 'docs/recipes/collaboration.md#backend-checklist'],
  },
  capabilityGapsApi: {
    gap: 'Its backend (redaction, per-person dedup, the daily cap, the weekly summary) is in server/features/capability-gaps: write it down as a recipe.',
  },
  credentialsApi: {
    gap: 'Its backend (the sealed store, the broker at the tool boundary, the scrubber and hub API 2.6) is in server/features/credentials: see docs/architecture/credentials.md.',
  },
  attentionInboxApi: {
    gap: 'Its backend (the inbox over approvals and sessions, batched questions, the morning brief) is in server/features/attention and server/features/briefs: see docs/architecture/agent-sessions.md.',
  },
  memoryApi: {
    gap: 'Its backend checklist (the visibility rule and the review queue) is in packages/memory and server/features/memory: write it down as a recipe.',
  },
  helpApi: { checklists: ['docs/recipes/write-help-articles-and-changelog.md#contact-support-and-the-backends'] },
  displayPreferencesApi: { checklists: ['docs/recipes/accessibility-settings.md#account-sync-backend-checklist'] },
  moderationApi: { checklists: ['docs/recipes/moderation-and-safety.md#backend-checklist'] },
  codeApi: {
    checklists: [
      'docs/recipes/connect-a-sandbox-backend.md#steps',
      'docs/recipes/add-a-language-server.md#steps-the-backends-language-server-proxy-backend-checklist',
      'docs/recipes/enable-local-mode-safely.md#backend-checklist',
    ],
  },
  integrationsApi: { checklists: ['docs/recipes/publish-an-integration.md#backend-checklist'] },
  approvalsApi: {
    checklists: [
      'docs/recipes/connect-an-approvals-backend.md#steps',
      'docs/recipes/connect-an-approvals-backend.md#policies',
    ],
  },
  accountsApi: {
    gap: 'Sealed credential store (AES-256-GCM, the account as AAD), strict pools, the step-boundary rollover and "Billed to": server/features/accounts; the key crosses the API once, inward, and no answer carries it.',
  },
  ledgerApi: {
    contractOnly:
      'One append-only row per model call, with the account, why it was chosen and every hop; mis-billed rows are flagged by comparing with the pool.',
  },
  spendApi: {
    gap: 'AI spend and its limits (the Spending tab): the report folded from the ledger summed per UTC slot (src/lib/spend-fold.ts; local hours and days in the viewer\u2019s zone, billed apart from subscription-equivalent, unpriced calls counted, never $0), and per-scope limits checked before a call is billed: server/features/ledger/report.ts and server/features/spend-limits; no recipe yet.',
  },
  modelsApi: {
    contractOnly:
      'The shipped catalogue and role chains, with an organisation’s own chains stored per role and feature key.',
  },
  fleetApi: {
    gap: 'Reservations per machine (the hub host always reserved, refused off in the table too), one serialized admission pump per machine with pressure waits, and runner end events on the card: server/features/fleet and server/features/sandboxes; no recipe yet.',
  },
  governanceApi: {
    gap: 'Compute quotas (a lease per sandbox under an advisory lock per scope, refuse or queue with the reason), the fleet observer that makes job history durable, safety scans on commits and imports (secrets, an offline OSV advisory database, licence classes) and the cost and tier reports read-only over the ledger: server/features/{quotas,safety-scans,cost-reports} and docs/architecture/governance.md; no recipe yet.',
  },
  importsApi: {
    gap: 'Legacy project import: the durable imports.run job (resume after a restart), the sources (an uploaded folder, a zip, a git URL cloned runner-side and pinned to the checked address, an admin-only server path, bulk), safe unzip and the inventory with no AI: server/features/imports; no recipe yet.',
  },
  claudeTransferApi: {
    gap: 'Transfer from Claude Code: a bundle checked (schema, checksums, safe paths, bounds) and applied with no AI to memory notes, rules, the plan and ledger, handoff records, read-only history and the knowledge index, idempotent by source path, and the takeover session: server/features/claude-transfer and docs/recipes/transfer-from-claude-code.md.',
  },
  previewsApi: {
    gap: 'Previews and published builds: the live preview proxy over runner port forwards (no network mode), versioned bundles at an opaque origin under CSP sandbox, share links, the game server that starts on first join and stops on last leave: server/features/previews and docs/previews.md; no recipe yet.',
  },
  runsApi: {
    gap: 'Multi-machine runs: roles in start groups over the server host’s own sandbox per run and leases on paired workers, readiness by output or command, addresses only where reachable, the timeout, the teardown that leaves nothing, the artifacts: server/features/runs and docs/architecture/runs.md; no recipe yet.',
  },
  machinesApi: {
    gap: 'Paired workers (one-time pairing codes, Ed25519 device keys), the owner’s opt-in, rules at three levels with DENY winning, leases with a per-call tool audit, the kill switch and revoke: server/features/machines and server/features/realtime/worker.ts; no recipe yet.',
  },
  mcpApi: {
    gap: 'The server’s own MCP server (/mcp): connection tokens, read tools always, write scopes off by default and granted only after a step-up, the organisation’s forbid switch, approvals by elicitation or the approvals inbox, connections limited to organisations or projects: server/features/mcp and docs/architecture/mcp-server.md; no recipe yet.',
  },
  knowledgeApi: { checklists: ['docs/recipes/init.md#backend-checklist'] },
  evaluationsApi: {
    gap: 'Evaluations and learned routing: a versioned suite of standard tasks run in sandbox folders through the background-test executor when a model joins or moves in the chains or the ladder, a worse model held off the ladder until a manager accepts it, success rates per ladder entry and task kind from task outcomes and the ledger: server/features/evaluations and docs/architecture/evaluations.md; no recipe yet.',
  },
  incidentsApi: {
    gap: 'Incidents from a failed health gate or an outside alert, one per deploy job, with one-click rollback through the deploy runner (refused when not reversible) and an append-only trail: server/features/incidents and docs/architecture/incidents.md; no recipe yet.',
  },
  taskReviewApi: {
    gap: 'A branch per task, its review and an optional push to an explicit outside remote with a credential by reference: server/features/sessions/task-branches.ts, task-branch-routes.ts and server/features/git/{compare,push}.ts (docs/architecture/git-and-lanes.md); no recipe yet.',
  },
  automationsApi: {
    gap: 'The durable queue (lease claim, fenced checkpoints, parking on budget, pool and account, the resume sweep) and the server’s own triggers (schedules, signed webhooks in and out, monitors) with their outputs: server/features/work-queue, server/features/triggers and docs/architecture/automations.md; no recipe yet.',
  },
  workflowsApi: {
    gap: 'Agent-written workflows: versions saved by name (a changed script is the next version), promotion of one version into the organisation or server library, runs replayed in the project’s sandbox with the per-workflow step cache and the tier rules: server/features/workflows and docs/architecture/workflows.md; no recipe yet.',
  },
  doneDefinitionsApi: {
    gap: 'The definition of done: stored versions (a stale base version is a conflict), /init’s draft from proven commands only, the verifier’s verdicts per task, every command through the test-job service: server/features/done-definitions and docs/architecture/done-and-documents.md; no recipe yet.',
  },
  projectDocumentsApi: {
    gap: 'Project memory documents: every write a version, the memory visibility filter in every query’s WHERE (counts included), the handoff written at session end and read at the next start: server/features/memory/documents and docs/architecture/done-and-documents.md; no recipe yet.',
  },
  extensionsApi: {
    gap: 'A code project’s skills (project, organisation and personal levels; /name and use_skill), hooks (run only in the project’s sandbox; an imported hook stays off until a person reviews its exact command) and tool library (agent-written tools promoted after review, versioned): server/features/{skills,hooks,tools} and docs/architecture/extensions.md; no recipe yet.',
  },
  supervisorStatusApi: {
    gap: 'The supervisor and the spend tripwire: mechanical checks every minute, the cheap judgment, the escalation ladder written on the session and filed in the inbox, thresholds per project and organisation, the spend jump that pauses every agent through the durable queue: server/features/supervisor, server/features/spend-tripwire and docs/architecture/supervisor.md; no recipe yet.',
  },
  onlineReposApi: {
    gap: 'A project\u2019s online repositories (GitHub or any https Git host): fetched, merged from and pushed to only when a person says so, over a public address git is pinned to, the credential a project secret; a merge that would conflict changes nothing and is handed to a session: server/features/online-repos and docs/architecture/online-repos.md; no recipe yet.',
  },
  sshTargetsApi: {
    gap: 'SSH targets (routers, NAS, hypervisors without an agent) through a paired worker: the credential a project secret opened only at the worker boundary, the host key pinned, read and write levels with DENY winning, leases riding a Direct worker lease, the audit before every command, the kill switch: server/features/ssh-targets and docs/architecture/ssh-targets.md; no recipe yet.',
  },
  progressApi: {
    gap: 'The live progress board: one page per ledger-style plan file with lines done and left per wave and phase counted from the file, each lane\u2019s current step and last activity (a quiet one flagged), what each blocked line waits on, and the open batched questions, whose answer is written back into the plan: server/features/progress and docs/architecture/progress-board.md; no recipe yet.',
  },
  coEditingApi: {
    gap: 'Agents co-editing one file: one shared live copy per file with edits anchored to characters, region claims that expire, the typecheck and affected tests after every change for every agent on it, and disk writes and commits only through the copy (read-only listing for people): server/features/co-editing and docs/architecture/co-editing.md; no recipe yet.',
  },
  startersApi: {
    gap: 'Starters and galleries: hub, organisation and personal templates (another organisation\u2019s reads as missing, the table\u2019s row-level security behind the rule), the hub\u2019s built-in web app, game server and plugin, a project started with its files and AGENTS.md: server/features/starters and docs/architecture/work-together.md; no recipe yet.',
  },
  mergeChecksApi: {
    gap: 'Per merge, every gate check selected or skipped and why, as `affected --explain` writes it (scripts/lib/affected/explain.ts, t2.sh keeps it as explain.json): server/features/fleet/merge-checks.ts reads the records under MERGE_CHECKS_ROOT and answers not found when none are recorded; docs/architecture/build-tooling.md; no recipe yet.',
  },
  roomApi: {
    gap: 'The coordination room: a channel per organisation and per project for people and agent sessions, free text beside claims (with an expiry, machines checked across the organisation), allocations, needs, blocks, hand-offs and releases, peers informing and never authorising, the chatter guard: server/features/coordination and docs/architecture/coordination.md; no recipe yet.',
  },
  checkBudgetApi: {
    gap: 'The check budget: every extra AI check (reviewer, verifier depth, mutation testing, review by the next model, plan critic, research, supervisor sweeps) a switch with its cost measured from the ledger, presets Full / Balanced / Conservative per project, session and workflow, a planner that picks each task\u2019s checks by risk and never skips what a push, a deploy, Full access or a proof needs, and switch-off suggestions a person accepts: server/features/check-budget and docs/architecture/check-budget.md; no recipe yet.',
  },
  projectFoldersApi: {
    gap: 'Project folders: the layout, writes outside a project with their reasons, stray files with move and delete, the scratch sweep: server/features/project-folders and docs/architecture/project-folders.md; no recipe yet.',
  },
  mcpServersApi: {
    gap: 'Outside MCP servers (tool tier 3): a registry at hub, organisation and personal level, the organisation\u2019s allowlist re-checked on every call, per-project enablement, stdio servers run in the project\u2019s sandbox and HTTP ones reached from it through its egress proxy (only declared hosts open), every call through the permission modes and the reviewer, a project\u2019s .mcp.json a suggestion only; per-entry sealed secrets given to the server only (stdio environment, HTTP header templates, redacted from results) and OAuth sign-in by the MCP authorization spec (per person or organisation, refreshed before a call and once on a 401): server/features/mcp-servers, packages/agent-runtime/src/tools/mcp-servers and docs/architecture/devices-and-credentials.md; no recipe yet.',
  },
  appLinkApi: {
    gap: 'Connections › AutoHUB (L.19, hub API 2.0): pairing this app with a hub by a one-time code and an Ed25519 device key sealed under the app secret, the stream down with heartbeats and backoff, signed sequenced batches up, the SQLite outbox (at-least-once, de-duplicated by row id), hidden projects, unlink wiping the key: server/features/app-link, server/core/link and packages/sdk/src/hub/app-link; no recipe yet.',
  },
  testsFirstApi: {
    gap: 'Tests-first mode (A5.10): the policy over a per-session row on both dialects, the gate on the session’s tool host before every edit, the proof and the completion at a turn’s end through the background test jobs on a snapshot, only the session’s person answering: server/features/tests-first and docs/architecture/tests-first.md; no recipe yet.',
  },
  sessionTerminalApi: {
    gap: 'Terminal mode (2026-11-29): a code session opened in its harness’s own terminal on the server’s machine (the interactive `claude` resumed on the session’s Claude Code session as its account, or this app’s CLI resumed on the session) through the code module’s live terminals; one writer at a time (a message or a change of harness refused with `session_in_terminal` while it runs); Claude Code’s turns read back from its transcript and marked seen: server/features/sessions/terminal and docs/backend/outside-engines.md; no recipe yet.',
  },
  chatHarnessesApi: {
    gap: 'The chat harnesses (2026-11-29): one list of every harness a chat can run on (this app’s agent, Claude Code, and each runtime registered in server/features/chat-harnesses/registry.ts: OpenCode, Codex from its lane) with its install, the person’s accounts and their sign-in, its models and whether it can answer here; the generic terminal sign-in (Claude Code’s, or a runtime’s, proxied: link and code); the coding apps a project imports from (their projects on this machine, their chats, instruction files and config applied as a transfer): server/features/chat-harnesses and docs/backend/outside-engines.md; no recipe yet.',
  },
  acceptanceApi: {
    gap: 'The acceptance list (A5.46): `.cuck/acceptance.json` in the repository with the server’s own half (the criteria a person approved, every run of a verify, the agent’s proposals) on both dialects; `mark_passing` runs the verify, a criteria change is a person’s card: server/features/acceptance and docs/architecture/long-horizon.md; no recipe yet.',
  },
  qualityApi: {
    gap: 'Round two’s quality switches (A5.42): one switch per item of the program, tiered defaults, a benchmark arm (CUCK_QUALITY_ARM) over the project’s own values over the defaults; the seams the turn loop asks (packages/agent-runtime/src/quality): server/features/quality and docs/architecture/quality-program.md; no recipe yet.',
  },
  codeReviewApi: {
    gap: 'The fresh-context diff reviewer’s findings (A5.48): every review and each finding’s fate in the shared subset, the person’s confirm or dismiss that sets the reviewer’s precision and threshold; the reviewer is packages/agent-runtime/src/review, wired by server/features/quality/lanes/review.ts: server/features/code-review and docs/architecture/code-review.md; no recipe yet.',
  },
  schedulesApi: {
    gap: 'Scheduled and looping tasks (A5.5): cron schedules settled on the app’s tick, each slot claimed once in the transaction that queues its run, a new session per run as its person; `/loop` with the app’s maximum; the schedule tools through the runtime’s `schedules` port: server/features/schedules and docs/architecture/schedules.md; no recipe yet.',
  },
  shadowApi: {
    gap: 'Shadow mode (A5.11): a new automation’s outputs recorded as what it would have made, never made, through the gate in the triggers’ executor; what people did beside it; promotion by a person only: server/features/shadow and docs/architecture/shadow-mode.md; no recipe yet.',
  },
  dependencyWatchApi: {
    gap: 'The dependency watch (A5.12): a per-project schedule running the watch, the upgrade branch as a lane, the definition of done as background test jobs on it, offers and held branches: server/features/dependency-watch and docs/architecture/dependency-watch.md; no recipe yet.',
  },
  bestOfNApi: {
    gap: 'Best of N: several attempts at one task in their own lanes, each verified, the person picking one: server/features/best-of-n; no recipe yet.',
  },
  projectMembersApi: {
    gap: 'A project’s members (accounts phase 3): any project, a personal one too, shared by a picked person’s id or an address, the people a manager may pick, members open and work but never manage: server/features/code/projects-service.ts and its scopes and members proofs; no recipe yet.',
  },
  areasApi: {
    gap: 'Project areas (one project, many sub-projects): detection, confirm / ignore / add, the session focus, area-scoped memory and promotion in place: server/features/code/areas, server/features/memory/areas.ts and docs/design/DESIGN.md § Areas; no recipe yet.',
  },
  swarmApi: {
    gap: 'The LAN swarm (L.23): discovery on the chosen interface, pairing once by code and device keys, leases and tool calls across instances, rooms and work queues spanning the swarm: server/features/swarm and docs/architecture/lan-swarm.md; no recipe yet.',
  },
  knowledgeIndexApi: {
    gap: 'The project index (every tracked file of a project by words, meaning and symbol, scoped to systems, reranked): the jobs, the exclusion rules, FTS5 and vectors, the fused search and the systems catalogue: server/features/knowledge-bases and docs/architecture/knowledge-index.md; no recipe yet.',
  },
  codeHomeApi: {
    gap: 'The Code tab home (project cards, folders of projects, pins of sessions, projects and folders): server/features/code-home and src/features/code/views/project-groups; no recipe yet.',
  },
  directoryApi: {
    contractOnly:
      'The people of this app (accounts phase 2c): the admins add, disable, promote and reset people; anyone changes their own password; a person disabled or reset loses their LAN page sign-ins (server/features/directory). Sign-in methods (accounts phase 4a): a person reads their own (a password, their AutoHUB links), removes a link while another way in remains, and sets a first password without a current one only when they have none; the admins’ list says how each person signs in.',
  },
  organizationsApi: {
    contractOnly:
      'Organisations (accounts phase 2d): the admins make shared ones; their owners and admins add, change and remove members in fixed roles (the last owner stays, a personal one takes no members); a device picks one with x-cuck-account, honoured only for a member (server/features/organizations).',
  },
  databasesApi: {
    contractOnly:
      'Databases and deployments linked to projects (backlog database-viewer-and-project-db-linking): an organisation’s SQLite files and PostgreSQL databases (through a paired machine, the connection a credential by name) and deploy-desk targets, linked many-to-many to its projects with notes; read-only browsing and queries, row changes and stop/restart only through a person-pressed approval card (server/features/databases).',
  },
  // @gen:backend-checklists
};
