/**
 * The HTTP backend's fragment table (../fragments.ts): one entry per feature API, its routes (`./<feature>.ts`: the
 * zod schemas its answers are validated with).
 *  - Core entries are the boot path, the same features as the mock's core entries (../mock/fragments.ts; the
 *    fragments test keeps the two in step): bundled with api.worker's start-up code.
 *  - Lazy entries (one line each) load the first time one of their endpoints is called, with their schemas (and zod's
 *    parts only they use).
 * `pnpm new:feature` adds a lazy entry at the anchor; `pnpm feature:remove` deletes it.
 */
import {
  type EndpointParams,
  type EndpointResult,
  type FeatureApi,
  type RequestEndpointId,
  authApi,
  billingApi,
  callsApi,
  chatApi,
  displayPreferencesApi,
  flagsApi,
  lifecycleApi,
  mediaApi,
  messagingApi,
  moderationApi,
  notificationsApi,
  settingsApi,
  voiceApi,
} from '../../contract/index.ts';
import { core, FragmentTable, lazy, type FragmentEntry } from '../fragments.ts';
import { authHttp } from './auth.ts';
import { billingHttp } from './billing.ts';
import { callsHttp } from './calls.ts';
import { chatHttp } from './chat.ts';
import { displayPreferencesHttp } from './display-preferences.ts';
import { flagsHttp } from './flags.ts';
import { lifecycleHttp } from './lifecycle.ts';
import { mediaHttp } from './media.ts';
import { messagingHttp } from './messaging.ts';
import { moderationHttp } from './moderation.ts';
import { notificationsHttp } from './notifications.ts';
import { settingsHttp } from './settings.ts';
import type { HttpRoute, HttpRoutesFor } from './types.ts';
import { voiceHttp } from './voice.ts';
import { labApi } from '../../contract/lab.ts';
import { filesApi } from '../../contract/files.ts';
import { documentsApi } from '../../contract/documents.ts';
import { imagesApi } from '../../contract/images.ts';
import { projectsApi } from '../../contract/projects.ts';
import { sharingApi } from '../../contract/sharing.ts';
import { appsApi } from '../../contract/apps.ts';
import { agentsApi } from '../../contract/agents.ts';
import { helpApi } from '../../contract/help.ts';
import { memoryApi } from '../../contract/memory.ts';
import { capabilityGapsApi } from '../../contract/capability-gaps.ts';
import { credentialsApi } from '../../contract/credentials.ts';
import { governanceApi } from '../../contract/governance.ts';
import { attentionInboxApi } from '../../contract/attention-inbox.ts';
import { knowledgeApi } from '../../contract/knowledge.ts';
import { workflowsApi } from '../../contract/workflows.ts';
import { codeApi } from '../../contract/code.ts';
import { integrationsApi } from '../../contract/integrations.ts';
import { approvalsApi } from '../../contract/approvals.ts';
import { modelsApi } from '../../contract/models.ts';
import { accountsApi } from '../../contract/accounts.ts';
import { ledgerApi } from '../../contract/ledger.ts';
import { fleetApi } from '../../contract/fleet.ts';
import { importsApi } from '../../contract/imports.ts';
import { claudeTransferApi } from '../../contract/claude-transfer.ts';
import { previewsApi } from '../../contract/previews.ts';
import { taskReviewApi } from '../../contract/task-review.ts';
import { runsApi } from '../../contract/runs.ts';
import { machinesApi } from '../../contract/machines.ts';
import { automationsApi } from '../../contract/automations.ts';
import { mcpApi } from '../../contract/mcp.ts';
import { incidentsApi } from '../../contract/incidents.ts';
import { doneDefinitionsApi } from '../../contract/done-definitions.ts';
import { coEditingApi } from '../../contract/co-editing.ts';
import { projectDocumentsApi } from '../../contract/project-documents.ts';
import { extensionsApi } from '../../contract/extensions.ts';
import { supervisorStatusApi } from '../../contract/supervisor-status.ts';
import { sshTargetsApi } from '../../contract/ssh-targets.ts';
import { onlineReposApi } from '../../contract/online-repos.ts';
import { startersApi } from '../../contract/starters.ts';
import { progressApi } from '../../contract/progress.ts';
import { mergeChecksApi } from '../../contract/merge-checks.ts';
import { roomApi } from '../../contract/room.ts';
import { evaluationsApi } from '../../contract/evaluations.ts';
import { checkBudgetApi } from '../../contract/check-budget.ts';
import { bestOfNApi } from '../../contract/best-of-n.ts';
import { projectFoldersApi } from '../../contract/project-folders.ts';
import { mcpServersApi } from '../../contract/mcp-servers.ts';
import { projectMembersApi } from '../../contract/project-members.ts';
import { areasApi } from '../../contract/areas.ts';
import { knowledgeIndexApi } from '../../contract/knowledge-index.ts';
import { appLinkApi } from '../../contract/app-link.ts';
import { testsFirstApi } from '../../contract/tests-first.ts';
import { sessionTerminalApi } from '../../contract/session-terminal.ts';
import { chatHarnessesApi } from '../../contract/chat-harnesses.ts';
import { qualityApi } from '../../contract/quality.ts';
import { acceptanceApi } from '../../contract/acceptance.ts';
import { codeReviewApi } from '../../contract/code-review.ts';
import { schedulesApi } from '../../contract/schedules.ts';
import { shadowApi } from '../../contract/shadow.ts';
import { dependencyWatchApi } from '../../contract/dependency-watch.ts';
import { swarmApi } from '../../contract/swarm.ts';
import { auditApi } from '../../contract/audit.ts';
import { storageLimitsApi } from '../../contract/storage-limits.ts';
import { spendApi } from '../../contract/spend.ts';
import { codeHomeApi } from '../../contract/code-home.ts';
import { directoryApi } from '../../contract/directory.ts';
import { organizationsApi } from '../../contract/organizations.ts';
import { databasesApi } from '../../contract/databases.ts';
// @gen:http-imports

/** Any feature's routes, as the table holds them (each entry is checked against its own API where it is written). */
export type AnyHttpRoutes = Readonly<Record<string, HttpRoute<never, unknown>>>;

/** A core fragment's routes. */
export function boot<A extends FeatureApi>(api: A, routes: HttpRoutesFor<A>): FragmentEntry<AnyHttpRoutes> {
  return core(api, routes as unknown as AnyHttpRoutes);
}

/** A fragment loaded on its first request: `load` must answer the routes of `api` (compile-checked). */
export function onDemand<A extends FeatureApi>(
  api: A,
  load: () => Promise<HttpRoutesFor<A>>,
): FragmentEntry<AnyHttpRoutes> {
  return lazy(api, load as unknown as () => Promise<AnyHttpRoutes>);
}

export const HTTP_FRAGMENTS: readonly FragmentEntry<AnyHttpRoutes>[] = [
  boot(chatApi, chatHttp),
  boot(settingsApi, settingsHttp),
  boot(mediaApi, mediaHttp),
  boot(notificationsApi, notificationsHttp),
  boot(authApi, authHttp),
  boot(messagingApi, messagingHttp),
  boot(voiceApi, voiceHttp),
  boot(callsApi, callsHttp),
  boot(billingApi, billingHttp),
  boot(flagsApi, flagsHttp),
  boot(lifecycleApi, lifecycleHttp),
  boot(displayPreferencesApi, displayPreferencesHttp),
  boot(moderationApi, moderationHttp),
  onDemand(labApi, async () => (await import('./lab.ts')).labHttp),
  onDemand(filesApi, async () => (await import('./files.ts')).filesHttp),
  onDemand(documentsApi, async () => (await import('./documents.ts')).documentsHttp),
  onDemand(imagesApi, async () => (await import('./images.ts')).imagesHttp),
  onDemand(projectsApi, async () => (await import('./projects.ts')).projectsHttp),
  onDemand(sharingApi, async () => (await import('./sharing.ts')).sharingHttp),
  onDemand(appsApi, async () => (await import('./apps.ts')).appsHttp),
  onDemand(agentsApi, async () => (await import('./agents.ts')).agentsHttp),
  onDemand(helpApi, async () => (await import('./help.ts')).helpHttp),
  onDemand(memoryApi, async () => (await import('./memory.ts')).memoryHttp),
  onDemand(capabilityGapsApi, async () => (await import('./capability-gaps.ts')).capabilityGapsHttp),
  onDemand(credentialsApi, async () => (await import('./credentials.ts')).credentialsHttp),
  onDemand(governanceApi, async () => (await import('./governance.ts')).governanceHttp),
  onDemand(attentionInboxApi, async () => (await import('./attention-inbox.ts')).attentionInboxHttp),
  onDemand(knowledgeApi, async () => (await import('./knowledge.ts')).knowledgeHttp),
  onDemand(workflowsApi, async () => (await import('./workflows.ts')).workflowsHttp),
  onDemand(codeApi, async () => (await import('./code.ts')).codeHttp),
  onDemand(integrationsApi, async () => (await import('./integrations.ts')).integrationsHttp),
  onDemand(approvalsApi, async () => (await import('./approvals.ts')).approvalsHttp),
  onDemand(modelsApi, async () => (await import('./models.ts')).modelsHttp),
  onDemand(accountsApi, async () => (await import('./accounts.ts')).accountsHttp),
  onDemand(ledgerApi, async () => (await import('./ledger.ts')).ledgerHttp),
  onDemand(fleetApi, async () => (await import('./fleet.ts')).fleetHttp),
  onDemand(importsApi, async () => (await import('./imports.ts')).importsHttp),
  onDemand(claudeTransferApi, async () => (await import('./claude-transfer.ts')).claudeTransferHttp),
  onDemand(previewsApi, async () => (await import('./previews.ts')).previewsHttp),
  onDemand(runsApi, async () => (await import('./runs.ts')).runsHttp),
  onDemand(machinesApi, async () => (await import('./machines.ts')).machinesHttp),
  onDemand(taskReviewApi, async () => (await import('./task-review.ts')).taskReviewHttp),
  onDemand(automationsApi, async () => (await import('./automations.ts')).automationsHttp),
  onDemand(mcpApi, async () => (await import('./mcp.ts')).mcpHttp),
  onDemand(incidentsApi, async () => (await import('./incidents.ts')).incidentsHttp),
  onDemand(doneDefinitionsApi, async () => (await import('./done-definitions.ts')).doneDefinitionsHttp),
  onDemand(coEditingApi, async () => (await import('./co-editing.ts')).coEditingHttp),
  onDemand(projectDocumentsApi, async () => (await import('./project-documents.ts')).projectDocumentsHttp),
  onDemand(extensionsApi, async () => (await import('./extensions.ts')).extensionsHttp),
  onDemand(supervisorStatusApi, async () => (await import('./supervisor-status.ts')).supervisorStatusHttp),
  onDemand(sshTargetsApi, async () => (await import('./ssh-targets.ts')).sshTargetsHttp),
  onDemand(onlineReposApi, async () => (await import('./online-repos.ts')).onlineReposHttp),
  onDemand(startersApi, async () => (await import('./starters.ts')).startersHttp),
  onDemand(progressApi, async () => (await import('./progress.ts')).progressHttp),
  onDemand(mergeChecksApi, async () => (await import('./merge-checks.ts')).mergeChecksHttp),
  onDemand(roomApi, async () => (await import('./room.ts')).roomHttp),
  onDemand(evaluationsApi, async () => (await import('./evaluations.ts')).evaluationsHttp),
  onDemand(checkBudgetApi, async () => (await import('./check-budget.ts')).checkBudgetHttp),
  onDemand(projectFoldersApi, async () => (await import('./project-folders.ts')).projectFoldersHttp),
  onDemand(mcpServersApi, async () => (await import('./mcp-servers.ts')).mcpServersHttp),
  onDemand(bestOfNApi, async () => (await import('./best-of-n.ts')).bestOfNHttp),
  onDemand(projectMembersApi, async () => (await import('./project-members.ts')).projectMembersHttp),
  onDemand(areasApi, async () => (await import('./areas.ts')).areasHttp),
  onDemand(knowledgeIndexApi, async () => (await import('./knowledge-index.ts')).knowledgeIndexHttp),
  onDemand(appLinkApi, async () => (await import('./app-link.ts')).appLinkHttp),
  onDemand(testsFirstApi, async () => (await import('./tests-first.ts')).testsFirstHttp),
  onDemand(sessionTerminalApi, async () => (await import('./session-terminal.ts')).sessionTerminalHttp),
  onDemand(chatHarnessesApi, async () => (await import('./chat-harnesses.ts')).chatHarnessesHttp),
  onDemand(qualityApi, async () => (await import('./quality.ts')).qualityHttp),
  onDemand(acceptanceApi, async () => (await import('./acceptance.ts')).acceptanceHttp),
  onDemand(codeReviewApi, async () => (await import('./code-review.ts')).codeReviewHttp),
  onDemand(schedulesApi, async () => (await import('./schedules.ts')).schedulesHttp),
  onDemand(shadowApi, async () => (await import('./shadow.ts')).shadowHttp),
  onDemand(dependencyWatchApi, async () => (await import('./dependency-watch.ts')).dependencyWatchHttp),
  onDemand(swarmApi, async () => (await import('./swarm.ts')).swarmHttp),
  onDemand(auditApi, async () => (await import('./audit.ts')).auditHttp),
  onDemand(storageLimitsApi, async () => (await import('./storage-limits.ts')).storageLimitsHttp),
  onDemand(spendApi, async () => (await import('./spend.ts')).spendHttp),
  onDemand(codeHomeApi, async () => (await import('./code-home.ts')).codeHomeHttp),
  onDemand(directoryApi, async () => (await import('./directory.ts')).directoryHttp),
  onDemand(organizationsApi, async () => (await import('./organizations.ts')).organizationsHttp),
  onDemand(databasesApi, async () => (await import('./databases.ts')).databasesHttp),
  // @gen:http-routes
];

/** The table HttpBackend serves from. */
export const httpFragments = (): FragmentTable<AnyHttpRoutes> => new FragmentTable(HTTP_FRAGMENTS);

/** Every request endpoint's route. */
export type HttpRoutes = { readonly [K in RequestEndpointId]: HttpRoute<EndpointParams<K>, EndpointResult<K>> };

/** Every route, lazy fragments loaded (tests, `pnpm contract:openapi`). */
export async function loadHttpRoutes(): Promise<HttpRoutes> {
  const all = await httpFragments().loadAll();
  return Object.assign({}, ...all.map(({ fragment }) => fragment)) as HttpRoutes;
}
