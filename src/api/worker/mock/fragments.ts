/**
 * The mock backend's fragment table (../fragments.ts): one entry per feature API.
 *  - Core entries are the boot path, bundled with api.worker's start-up code: what the shell and the chat (the default
 *    tab) call while the first screen loads (the request log of a cold load of `/`, `window.__app.requestLog()` in an
 *    e2e build). Their variants are in src/mocks/core.ts. Keep this list in step with the HTTP table's core entries
 *    (../http/routes.ts).
 *  - Lazy entries (one line each) load the first time one of their endpoints is called: the fragment module, its
 *    variants (`MockFragment.data`) and the state it lends.
 * `pnpm new:feature` adds a lazy entry at the anchor; `pnpm feature:remove` deletes it.
 */
import {
  type FeatureApi,
  type RealtimeAction,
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
import type { CallContext } from '../backend.ts';
import { core, FragmentTable, lazy, type FragmentEntry } from '../fragments.ts';
import { createAuthMock } from './auth.ts';
import { createBillingMock } from './billing.ts';
import { createCallsMock } from './calls.ts';
import { createChatMock } from './chat.ts';
import type { MockContext, MockFragment } from './context.ts';
import { createDisplayPreferencesMock } from './display-preferences.ts';
import { createFlagsMock } from './flags.ts';
import { createLifecycleMock } from './lifecycle.ts';
import { createMediaMock } from './media.ts';
import { createMessagingMock } from './messaging.ts';
import { createModerationMock } from './moderation.ts';
import { createNotificationsMock } from './notifications.ts';
import { createSettingsMock } from './settings.ts';
import { createVoiceMock } from './voice.ts';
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
// @gen:mock-imports

type AnyHandler = (params: never, ctx: CallContext) => Promise<unknown>;

/** Any feature's fragment, as the table holds it (each entry is checked against its own API where it is written). */
export interface AnyMockFragment extends Omit<MockFragment<FeatureApi>, 'handlers'> {
  readonly handlers: (mock: MockContext) => Readonly<Record<string, AnyHandler>>;
}

/** A core fragment: its handlers (its variants are in src/mocks/core.ts). */
export function boot<A extends FeatureApi>(
  api: A,
  handlers: MockFragment<A>['handlers'],
): FragmentEntry<AnyMockFragment> {
  const fragment: AnyMockFragment = { handlers };
  return core(api, fragment);
}

/** A fragment loaded on its first request: `load` must answer the fragment of `api` (compile-checked). */
export function onDemand<A extends FeatureApi>(
  api: A,
  load: () => Promise<MockFragment<A>>,
  options: { readonly wakesOn?: readonly RealtimeAction['type'][] } = {},
): FragmentEntry<AnyMockFragment> {
  return lazy(api, load as unknown as () => Promise<AnyMockFragment>, options);
}

/** The client actions the coding workspace answers (terminal input, language-server traffic). */
const CODE_ACTIONS: readonly RealtimeAction['type'][] = [
  'code.terminal.input',
  'code.terminal.resize',
  'code.terminal.attach',
  'code.lsp.open',
  'code.lsp.change',
  'code.lsp.close',
  'code.lsp.request',
];

export const MOCK_FRAGMENTS: readonly FragmentEntry<AnyMockFragment>[] = [
  boot(chatApi, createChatMock),
  boot(settingsApi, createSettingsMock),
  boot(mediaApi, createMediaMock),
  boot(notificationsApi, createNotificationsMock),
  boot(authApi, createAuthMock),
  boot(messagingApi, createMessagingMock),
  boot(voiceApi, createVoiceMock),
  boot(callsApi, createCallsMock),
  boot(billingApi, createBillingMock),
  boot(flagsApi, createFlagsMock),
  boot(lifecycleApi, createLifecycleMock),
  boot(displayPreferencesApi, createDisplayPreferencesMock),
  boot(moderationApi, createModerationMock),
  onDemand(labApi, async () => (await import('./lab.ts')).labMockFragment),
  onDemand(filesApi, async () => (await import('./files.ts')).filesMockFragment),
  onDemand(documentsApi, async () => (await import('./documents.ts')).documentsMockFragment),
  onDemand(imagesApi, async () => (await import('./images.ts')).imagesMockFragment),
  // A board's `viewing` action may arrive before the board's first request finished loading the fragment.
  onDemand(projectsApi, async () => (await import('./projects.ts')).projectsMockFragment, { wakesOn: ['viewing'] }),
  onDemand(sharingApi, async () => (await import('./sharing.ts')).sharingMockFragment),
  onDemand(appsApi, async () => (await import('./apps.ts')).appsMockFragment),
  onDemand(agentsApi, async () => (await import('./agents.ts')).agentsMockFragment),
  onDemand(helpApi, async () => (await import('./help.ts')).helpMockFragment),
  onDemand(memoryApi, async () => (await import('./memory.ts')).memoryMockFragment),
  onDemand(capabilityGapsApi, async () => (await import('./capability-gaps.ts')).capabilityGapsMockFragment),
  onDemand(credentialsApi, async () => (await import('./credentials.ts')).credentialsMockFragment),
  onDemand(governanceApi, async () => (await import('./governance.ts')).governanceMockFragment),
  onDemand(attentionInboxApi, async () => (await import('./attention-inbox.ts')).attentionInboxMockFragment),
  onDemand(knowledgeApi, async () => (await import('./knowledge.ts')).knowledgeMockFragment),
  onDemand(workflowsApi, async () => (await import('./workflows.ts')).workflowsMockFragment),
  onDemand(codeApi, async () => (await import('./code.ts')).codeMockFragment, { wakesOn: CODE_ACTIONS }),
  onDemand(integrationsApi, async () => (await import('./integrations.ts')).integrationsMockFragment),
  onDemand(approvalsApi, async () => (await import('./approvals.ts')).approvalsMockFragment),
  onDemand(modelsApi, async () => (await import('./models.ts')).modelsMockFragment),
  onDemand(accountsApi, async () => (await import('./accounts.ts')).accountsMockFragment),
  onDemand(ledgerApi, async () => (await import('./ledger.ts')).ledgerMockFragment),
  onDemand(fleetApi, async () => (await import('./fleet.ts')).fleetMockFragment),
  onDemand(importsApi, async () => (await import('./imports.ts')).importsMockFragment),
  onDemand(claudeTransferApi, async () => (await import('./claude-transfer.ts')).claudeTransferMockFragment),
  onDemand(previewsApi, async () => (await import('./previews.ts')).previewsMockFragment),
  onDemand(runsApi, async () => (await import('./runs.ts')).runsMockFragment),
  onDemand(machinesApi, async () => (await import('./machines.ts')).machinesMockFragment),
  onDemand(taskReviewApi, async () => (await import('./task-review.ts')).taskReviewMockFragment),
  onDemand(automationsApi, async () => (await import('./automations.ts')).automationsMockFragment),
  onDemand(mcpApi, async () => (await import('./mcp.ts')).mcpMockFragment),
  onDemand(incidentsApi, async () => (await import('./incidents.ts')).incidentsMockFragment),
  onDemand(doneDefinitionsApi, async () => (await import('./done-definitions.ts')).doneDefinitionsMockFragment),
  onDemand(coEditingApi, async () => (await import('./co-editing.ts')).coEditingMockFragment),
  onDemand(projectDocumentsApi, async () => (await import('./project-documents.ts')).projectDocumentsMockFragment),
  onDemand(extensionsApi, async () => (await import('./extensions.ts')).extensionsMockFragment),
  onDemand(supervisorStatusApi, async () => (await import('./supervisor-status.ts')).supervisorStatusMockFragment),
  onDemand(sshTargetsApi, async () => (await import('./ssh-targets.ts')).sshTargetsMockFragment),
  onDemand(onlineReposApi, async () => (await import('./online-repos.ts')).onlineReposMockFragment),
  onDemand(startersApi, async () => (await import('./starters.ts')).startersMockFragment),
  onDemand(progressApi, async () => (await import('./progress.ts')).progressMockFragment),
  onDemand(mergeChecksApi, async () => (await import('./merge-checks.ts')).mergeChecksMockFragment),
  onDemand(roomApi, async () => (await import('./room.ts')).roomMockFragment),
  onDemand(evaluationsApi, async () => (await import('./evaluations.ts')).evaluationsMockFragment),
  onDemand(checkBudgetApi, async () => (await import('./check-budget.ts')).checkBudgetMockFragment),
  onDemand(projectFoldersApi, async () => (await import('./project-folders.ts')).projectFoldersMockFragment),
  onDemand(mcpServersApi, async () => (await import('./mcp-servers.ts')).mcpServersMockFragment),
  onDemand(bestOfNApi, async () => (await import('./best-of-n.ts')).bestOfNMockFragment),
  onDemand(projectMembersApi, async () => (await import('./project-members.ts')).projectMembersMockFragment),
  onDemand(areasApi, async () => (await import('./areas.ts')).areasMockFragment),
  onDemand(knowledgeIndexApi, async () => (await import('./knowledge-index.ts')).knowledgeIndexMockFragment),
  onDemand(appLinkApi, async () => (await import('./app-link.ts')).appLinkMockFragment),
  onDemand(testsFirstApi, async () => (await import('./tests-first.ts')).testsFirstMockFragment),
  onDemand(sessionTerminalApi, async () => (await import('./session-terminal.ts')).sessionTerminalMockFragment),
  onDemand(chatHarnessesApi, async () => (await import('./chat-harnesses.ts')).chatHarnessesMockFragment),
  onDemand(qualityApi, async () => (await import('./quality.ts')).qualityMockFragment),
  onDemand(acceptanceApi, async () => (await import('./acceptance.ts')).acceptanceMockFragment),
  onDemand(codeReviewApi, async () => (await import('./code-review.ts')).codeReviewMockFragment),
  onDemand(schedulesApi, async () => (await import('./schedules.ts')).schedulesMockFragment),
  onDemand(shadowApi, async () => (await import('./shadow.ts')).shadowMockFragment),
  onDemand(dependencyWatchApi, async () => (await import('./dependency-watch.ts')).dependencyWatchMockFragment),
  onDemand(swarmApi, async () => (await import('./swarm.ts')).swarmMockFragment),
  onDemand(auditApi, async () => (await import('./audit.ts')).auditMockFragment),
  onDemand(storageLimitsApi, async () => (await import('./storage-limits.ts')).storageLimitsMockFragment),
  onDemand(spendApi, async () => (await import('./spend.ts')).spendMockFragment),
  onDemand(codeHomeApi, async () => (await import('./code-home.ts')).codeHomeMockFragment),
  onDemand(directoryApi, async () => (await import('./directory.ts')).directoryMockFragment),
  onDemand(organizationsApi, async () => (await import('./organizations.ts')).organizationsMockFragment),
  onDemand(databasesApi, async () => (await import('./databases.ts')).databasesMockFragment),
  // @gen:mock-handlers
];

/** The table MockBackend serves from (one per worker: the modules load once; each backend instantiates its own). */
export const mockFragments = (): FragmentTable<AnyMockFragment> => new FragmentTable(MOCK_FRAGMENTS);
