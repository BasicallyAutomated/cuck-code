/**
 * The server's modules, in order: core runs their migrations, hooks (`enrichPrincipal` in this order) and seeds in
 * it, so a module comes after the ones whose tables it references. One line per module, removed with its folder
 * (docs/backend/README.md › Removing a module). Recipe: docs/recipes/add-a-server-module.md.
 */
import { migrationSources } from '../core/app.ts';
import { loadMigrations } from '../core/db/migrate.ts';
import { moduleNeeds, withoutModules } from '../core/db/table-deps.ts';
import type { ServerModule } from '../core/module.ts';
import { localIdentityModule } from './auth/local.ts';
import { lifecycleModule } from './lifecycle/module.ts';
import { uploadsModule } from './uploads/module.ts';
import { chatModule } from './chat/module.ts';
import { filesModule } from './files/module.ts';
import { realtimeModule } from './realtime/module.ts';
import { notificationsModule } from './notifications/module.ts';
import { auditModule } from './audit/module.ts';
import { settingsModule } from './settings/module.ts';
import { flagsModule } from './flags/module.ts';
import { approvalsModule } from './approvals/module.ts';
import { integrationsModule } from './integrations/module.ts';
import { helpModule } from './help/module.ts';
import { accountsModule } from './accounts/module.ts';
import { ledgerModule } from './ledger/module.ts';
import { modelsModule } from './models/module.ts';
import { machinesModule } from './machines/module.ts';
import { memoryModule } from './memory/module.ts';
import { storageModule } from './storage/module.ts';
import { codeProjectsModule } from './code/projects-module.ts';
import { fleetModule } from './fleet/module.ts';
import { sandboxesModule } from './sandboxes/module.ts';
import { codeModule } from './code/module.ts';
import { importsModule } from './imports/module.ts';
import { lanesModule } from './lanes/module.ts';
import { coEditingModule } from './co-editing/module.ts';
import { sessionsModule } from './sessions/module.ts';
import { capabilityGapsModule } from './capability-gaps/module.ts';
import { previewsModule } from './previews/module.ts';
import { projectSecretsModule } from './project-secrets/module.ts';
import { backupsModule } from './backups/module.ts';
import { incidentsModule } from './incidents/module.ts';
import { deploysModule } from './deploys/module.ts';
import { knowledgeModule } from './knowledge/module.ts';
import { workflowsModule } from './workflows/module.ts';
import { workQueueModule } from './work-queue/module.ts';
import { triggersModule } from './triggers/module.ts';
import { schedulesModule } from './schedules/module.ts';
import { shadowModule } from './shadow/module.ts';
import { dependencyWatchModule } from './dependency-watch/module.ts';
import { attentionModule } from './attention/module.ts';
import { briefsModule } from './briefs/module.ts';
import { mcpModule } from './mcp/module.ts';
import { runsModule } from './runs/module.ts';
import { safetyScansModule } from './safety-scans/module.ts';
import { costReportsModule } from './cost-reports/module.ts';
import { doneDefinitionsModule } from './done-definitions/module.ts';
import { documentsModule } from './memory/documents/module.ts';
import { enginesModule } from './engines/module.ts';
import { progressModule } from './progress/module.ts';
import { skillsModule } from './skills/module.ts';
import { hooksModule } from './hooks/module.ts';
import { toolLibraryModule } from './tools/module.ts';
import { supervisorModule } from './supervisor/module.ts';
import { spendTripwireModule } from './spend-tripwire/module.ts';
import { sshTargetsModule } from './ssh-targets/module.ts';
import { onlineReposModule } from './online-repos/module.ts';
import { lanModule } from './lan/module.ts';
import { swarmModule } from './swarm/module.ts';
import { appLinkModule } from './app-link/module.ts';
import { activityRecordingModule } from './activity-recording/module.ts';
import { sandboxEgressModule } from './sandbox-egress/module.ts';
import { startersModule } from './starters/module.ts';
import { forksModule } from './forks/module.ts';
import { testsFirstModule } from './tests-first/module.ts';
import { coordinationModule } from './coordination/module.ts';
import { governanceModule } from './governance/module.ts';
import { evaluationsModule } from './evaluations/module.ts';
import { checkBudgetModule } from './check-budget/module.ts';
import { spendLimitsModule } from './spend-limits/module.ts';
import { bestOfNModule } from './best-of-n/module.ts';
import { projectFoldersModule } from './project-folders/module.ts';
import { mcpServersModule } from './mcp-servers/module.ts';
import { credentialsModule } from './credentials/module.ts';
import { knowledgeBasesModule } from './knowledge-bases/module.ts';
import { knowledgeSystemsModule } from './knowledge-systems/module.ts';
import { claudeTransferModule } from './claude-transfer/module.ts';
import { chatHarnessesModule } from './chat-harnesses/module.ts';
import { qualityModule } from './quality/module.ts';
import { reproFirstModule } from './repro-first/module.ts';
import { testGuardModule } from './test-guard/module.ts';
import { acceptanceModule } from './acceptance/module.ts';
import { codeReviewModule } from './code-review/module.ts';
import { codeHomeModule } from './code-home/module.ts';
import { directoryModule } from './directory/module.ts';
import { organizationsModule } from './organizations/module.ts';
import { databasesModule } from './databases/module.ts';
import { voiceModule } from './voice/module.ts';
import { canvasDocumentsModule } from './documents/module.ts';
import { assistantsModule } from './assistants/module.ts';
// @gen:server-module-imports

/**
 * The engine's modules (SQLite, one person; docs/architecture/local-mode.md), in migration order: core first, then
 * these, each module after every module whose tables it references. The archived hosted build's list and its auth and
 * orgs modules live on `archive/server-mode` (L.11, L.13).
 */
export const LOCAL_MODULES: readonly ServerModule[] = [
  localIdentityModule,
  // L.7 (cc183): the service status (no database), uploads and their signed links (bytes in
  // STORAGE_LOCAL_DIR, the links signed with the app secret's `uploads` key, so they open after a relaunch), and the
  // person's drive. Both dialects (server/features/{uploads,files}/*.test.ts).
  lifecycleModule,
  uploadsModule,
  // Assistant chats (L.5): both dialects; the content is searched with a prefix LIKE on SQLite (no tsvector), and the
  // messenger's only person is the local one (server/features/chat/chat-local.test.ts).
  chatModule,
  filesModule,
  // The chat canvas's documents (issue engine-documents-assistants): each its owner's, every version kept
  // (server/features/documents/documents.test.ts).
  canvasDocumentsModule,
  // The realtime socket and the in-app notification center (L.4): both dialects, the socket on loopback with the
  // launch token (server/features/realtime/hub.ts), the center with no mail (server/core/notification-channels.ts).
  realtimeModule,
  notificationsModule,
  // The audit log (L.7, cc183): hash-chained, append-only by its own SQLite triggers (server/features/audit).
  auditModule,
  settingsModule,
  // Remote feature flags (L.7, cc183): FLAG_RULES for the one person (server/features/flags).
  flagsModule,
  // Approval cards the one person answers (L.4): both dialects (server/features/approvals).
  approvalsModule,
  // Integrations and plugins (L.7, cc183): the global directory, the person's installs and plugin storage
  // (server/features/integrations/integrations.test.ts on both dialects).
  integrationsModule,
  // Help articles, release notes and the feedback inbox (L.7, cc183; server/features/help/help-local.test.ts).
  helpModule,
  // AI accounts, the ledger and the models (L.4): pools per project plus the app default, keys from the environment
  // in memory only (server/features/accounts/verify-*.test.ts and ledger/verify-local-accounts-ledger.test.ts).
  accountsModule,
  ledgerModule,
  modelsModule,
  // Shared memory (L.5): vectors as Float32 BLOBs compared in process, and BM25 over the visible rows
  // (server/features/memory/local-store.ts, verify-local-memory.test.ts).
  memoryModule,
  // Knowledge bases (Lab › Knowledge, a chat's Knowledge bases): text documents split into passages, searched by their
  // words and, with an embedder, their meaning (server/features/knowledge-bases).
  knowledgeBasesModule,
  // Custom assistants (engine-documents-assistants): each its owner's; a chat's turn applies the one it picked
  // (server/features/assistants/assistants.test.ts, ../sessions/turn-context.ts).
  assistantsModule,
  // The systems of a project's index (its named parts, a file's systems, detection again; the re-tag job):
  // server/features/knowledge-systems.
  knowledgeSystemsModule,
  storageModule,
  codeProjectsModule,
  // The fleet and the sandboxes (L.8, both dialects: server/features/fleet, server/features/sandboxes): this machine's
  // reservation and the board; the Docker sandbox runner is optional (no runner linked: commands run here).
  fleetModule,
  sandboxesModule,
  // Local mode runs a project's commands on this machine (server/features/code/execution.ts).
  codeModule,
  // Legacy project import (L.7, cc183): zips, folders, git URLs, folders under IMPORT_SERVER_ROOTS on this machine and
  // a paired machine's folder; the secret scan moves values into the project's secrets, the safety scan gates
  // (server/features/imports/imports-local.test.ts). The chosen blocks wait for governance below.
  importsModule,
  // Lanes and blame (server/features/lanes/lanes.test.ts): the `cuck_lanes` records table, after the code projects.
  lanesModule,
  // Agent sessions (L.4) after the code projects and the accounts: both dialects; their turns run in the in-process
  // engine (server/features/engine/local.ts: journal, resume, drain), prompts filed as approvals, commands sandboxed.
  sessionsModule,
  // Starters and forks (L.7, both dialects): templates a project starts from, and sessions made from another's step.
  startersModule,
  forksModule,
  // Tests-first mode (A5.10, server/features/tests-first/verify-tests-first.test.ts): its table in the shared subset.
  testsFirstModule,
  // Round two's quality switches (A5.42, docs/architecture/quality-program.md): a project's own values for the
  // program's switches, read by the session wiring (server/features/quality/wiring.ts); after the code projects.
  qualityModule,
  // Reproduction-first (round two, lane TESTS; A5.45): a bug fix's repro and its run on the pre-fix tree, one row per
  // session (server/features/repro-first/verify-repro-first.test.ts); after the sessions it references.
  reproFirstModule,
  // Test protection's per-session record (round two, lane TESTS; A5.45): each turn's starting tree and the tests the
  // session created (server/features/test-guard/verify-test-guard.test.ts); after the sessions it references.
  testGuardModule,
  // The long-horizon harness (A5.46, docs/architecture/long-horizon.md): the acceptance list's server half and the
  // file-state ledger, both dialects; after the quality switches it reads.
  acceptanceModule,
  // The diff reviewer's findings (A5.48, docs/architecture/code-review.md): its runs and findings in the shared subset,
  // and the person's decisions that set its precision; read by the review lane (server/features/quality/lanes/review.ts).
  codeReviewModule,
  // Missing-tool reports (L.7, cc183): the person's own, the weekly summary an in-app notification to them
  // (server/features/capability-gaps/capability-gaps-local.test.ts).
  capabilityGapsModule,
  // Previews and published builds (L.7, both dialects: ./previews/verify-local-previews.test.ts), each at its own
  // origin, shares signed with the app secret; the project's plans and knowledge files.
  previewsModule,
  knowledgeModule,
  // Paired machines (L.8, both dialects: server/features/machines/verify-local-machines.test.ts): the app's workers,
  // each at its own ceiling (sandbox by default), and the worker endpoint `/v1/machines/connect`.
  machinesModule,
  // Secrets by reference and project backups (L.7, cc183): values sealed under the app secret's `project-secrets` key
  // and resolved by name at the exec seam; nightly bundles in <PROJECTS_ROOT>/backups on this disk
  // (server/features/project-secrets/verify-local-records.test.ts).
  projectSecretsModule,
  backupsModule,
  // Multi-machine runs (L.8): in memory, so both dialects; a run never takes or names this app's own ports or
  // storage (server/features/runs/own-guard.ts, server/features/runs/verify-local-runs.test.ts).
  runsModule,
  // Safety scans (L.7, cc183): the person's policy, the offline advisory database, manual and import scans
  // (server/features/safety-scans/safety-scans-local.test.ts).
  safetyScansModule,
  // Cost reports (L.7): read-only over the ledger, machine time from the kept fleet minutes (core/fleet-minutes.ts).
  costReportsModule,
  // Incidents, the deploy desk and the outside engines (L.9): both dialects. The desk's targets are app settings and
  // the asker is the local person (server/features/deploys/local.ts, verify-local-desk.test.ts); the engines' costs go
  // on the ledger (server/features/engines).
  incidentsModule,
  deploysModule,
  // Workflows, the durable queue and the triggers (L.6, both dialects: server/features/work-queue/
  // verify-local-queue.test.ts): the queue's claim is one `update … returning` (one writer), webhooks are signed with
  // the app secret, a workflow's code runs in a sandbox on this machine.
  workflowsModule,
  workQueueModule,
  triggersModule,
  // Schedules, shadow mode and the dependency watch (A5.5, A5.11, A5.12; both dialects: ./schedules/
  // verify-schedules.test.ts, ./shadow/verify-shadow-mode.test.ts, ./dependency-watch/verify-dependency-watch.test.ts).
  schedulesModule,
  shadowModule,
  dependencyWatchModule,
  // The definition of done (L.6) and project memory documents (L.5).
  doneDefinitionsModule,
  // Project memory documents and the MCP server (L.5): both dialects. MCP answers on loopback, the launch token as
  // the local person (server/features/mcp/local.ts), connections limited to the projects they name.
  documentsModule,
  // The attention inbox and the morning brief (L.6): per app, in-app notification only.
  attentionModule,
  briefsModule,
  mcpModule,
  enginesModule,
  // Skills, hooks and the tool library (L.5): both dialects; hooks run where the agent's commands run (sandboxed
  // by default: server/features/hooks/port.ts).
  skillsModule,
  hooksModule,
  toolLibraryModule,
  // The supervisor and the spend tripwire (L.6): the tripwire stops a session over the app's own limit.
  supervisorModule,
  spendTripwireModule,
  // SSH targets (L.8, both dialects): through the paired machines; their credentials are project secrets, so its
  // routes answer not found until project secrets run in local mode (L.7).
  sshTargetsModule,
  // Online repositories (GitHub or any https Git host): fetched, merged from and pushed to when a person says so.
  onlineReposModule,
  // The sandbox egress log (L.8, both dialects): every egress frame a linked runner sends lands in it.
  sandboxEgressModule,
  // The live progress board (L.7): plans, lanes, the fleet, the queue and the questions.
  progressModule,
  // Shared copies (A4g.9): no tables, so both dialects.
  coEditingModule,
  // The coordination room per project (A2.41), governance of where information goes and evaluations with learned
  // routing (L.7, both dialects; the policy and the routing are the app's, under Settings).
  coordinationModule,
  governanceModule,
  evaluationsModule,
  // The optional web page on the person's own network (A1.20); off until switched on.
  lanModule,
  // The LAN swarm (L.23, both dialects: server/features/swarm/verify-lan-swarm.test.ts): other instances on the LAN
  // page's interface, paired once; their sessions lease this machine through its worker gateway, at its ceiling.
  swarmModule,
  // The check budget (L.6): per app or project.
  checkBudgetModule,
  // Spend limits (the Spending tab, 2026-11-25): per app, project, system or model, checked before each billed
  // call (server/features/spend-limits/check.ts); after the accounts, the ledger and governance whose rows it folds in.
  spendLimitsModule,
  // Project folders (A1.21–A1.23): both dialects (server/features/project-folders).
  projectFoldersModule,
  // Outside MCP servers (L.5): both dialects (server/features/mcp-servers).
  mcpServersModule,
  // Connections › AutoHUB (L.19): this app linked to a hub by a device key; after the code projects it offers.
  appLinkModule,
  // Credentials (2026-11-24, docs/architecture/credentials.md): the person's own, used by agents by name only;
  // after the app link, whose 2.6 `hubCredentials` it reads.
  credentialsModule,
  // What a linked app keeps for its hub (P.8, P.15, L.21): spend, insight and attention rows, and the launch sweep;
  // after the app link whose outbox it fills (server/features/activity-recording).
  activityRecordingModule,
  // Best-of-N (L.7) last, after the lanes and the sessions it runs on.
  bestOfNModule,
  // Transfer from Claude Code: a bundle `cuck transfer` exported, applied with no AI after the projects, memory,
  // documents, knowledge bases and sessions it writes to; "Continue from Claude Code" opens a session over it.
  claudeTransferModule,
  // The chat harnesses (src/api/contract/chat-harnesses.ts): the list the harness menus read, the generic terminal
  // sign-in, OpenCode as a harness and as an import source (server/features/chat-harnesses). No table of its own.
  chatHarnessesModule,
  // The Code tab's home: folders of projects, card activity, pins of every kind (after code projects and sessions).
  codeHomeModule,
  // The people of this app (accounts phase 2c): the admins add, disable and promote people and set their passwords;
  // anyone changes their own. No tables of its own; it ends a person's LAN page sign-ins through the lan module.
  directoryModule,
  // Organisations (accounts phase 2d): the admins make shared ones; their owners and admins manage the members.
  organizationsModule,
  // Databases and deployments linked to projects (backlog database-viewer-and-project-db-linking): after the code
  // projects, the machines, the credentials and the organisations its tables reference.
  databasesModule,
  // A chat's voice turn (capability `media.sessionVoice`): a recording's words, heard by the person's speech-to-text
  // account (server/features/voice). No tables; after the accounts whose keys it opens.
  voiceModule,
  // @gen:server-modules
];

/**
 * LOCAL_MODULES without `ids` AND every module whose migrations need their tables (core/db/table-deps.ts), in order:
 * what a proof composes for "the app without X". Leaving out only X made the app fail to migrate (2026-11-26: engines'
 * 0004 named the sessions module's `agent_sessions`), so a negative control proved nothing. `alsoDropped` names the rest.
 */
export function localModulesWithout(ids: ReadonlySet<string>): {
  readonly modules: readonly ServerModule[];
  readonly alsoDropped: readonly string[];
} {
  return withoutModules(LOCAL_MODULES, ids, moduleNeeds(loadMigrations(migrationSources(LOCAL_MODULES))));
}
