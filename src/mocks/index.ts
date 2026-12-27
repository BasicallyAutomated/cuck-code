/**
 * The complete mock dataset for one seed, keyed by endpoint id: exactly what the MockBackend serves (or
 * pages of it). Nothing here runs on import except the static stream scripts.
 *
 * Composed from the core (./core.ts: the boot path's variants, which MockBackend builds at start-up) and one
 * stub-data file per other feature (`./<feature>.mock.ts`): one import and one spread line each. MockBackend never
 * builds this whole object: each of those features' fragments brings its own variants when it loads
 * (`MockFragment.data`, src/api/worker/mock/fragments.ts). Tests read it whole, and it gives the dataset its type.
 * `satisfies Record<EndpointId, …>` fails to compile when an endpoint has no variants.
 */
import type { EndpointId } from '../api/contract/index.ts';
import { createCoreMockDataset } from './core.ts';
import { createLabMocks } from './lab.mock.ts';
import { createFilesMocks } from './files.mock.ts';
import { createDocumentsMocks } from './documents.mock.ts';
import { createImagesMocks } from './images.mock.ts';
import { createProjectsMocks } from './projects.mock.ts';
import { createSharingMocks } from './sharing.mock.ts';
import { createAppsMocks } from './apps.mock.ts';
import { createAgentsMocks } from './agents.mock.ts';
import { createHelpMocks } from './help.mock.ts';
import { createMemoryMocks } from './memory.mock.ts';
import { createCapabilityGapsMocks } from './capability-gaps.mock.ts';
import { createGovernanceMocks } from './governance.mock.ts';
import { createAttentionInboxMocks } from './attention-inbox.mock.ts';
import { createKnowledgeMocks } from './knowledge.mock.ts';
import { createWorkflowsMocks } from './workflows.mock.ts';
import { createCodeMocks } from './code.mock.ts';
import { createIntegrationsMocks } from './integrations.mock.ts';
import { createApprovalsMocks } from './approvals.mock.ts';
import { createModelsMocks } from './models.mock.ts';
import { createAccountsMocks } from './accounts.mock.ts';
import { createLedgerMocks } from './ledger.mock.ts';
import { createFleetMocks } from './fleet.mock.ts';
import { createImportsMocks } from './imports.mock.ts';
import { createClaudeTransferMocks } from './claude-transfer.mock.ts';
import { createPreviewsMocks } from './previews.mock.ts';
import { createMachinesMocks } from './machines.mock.ts';
import { createTaskReviewMocks } from './task-review.mock.ts';
import { createAutomationsMocks } from './automations.mock.ts';
import { createMcpMocks } from './mcp.mock.ts';
import { createIncidentsMocks } from './incidents.mock.ts';
import { createRunsMocks } from './runs.mock.ts';
import { createDoneDefinitionsMocks } from './done-definitions.mock.ts';
import { createCoEditingMocks } from './co-editing.mock.ts';
import { createProjectDocumentsMocks } from './project-documents.mock.ts';
import { createExtensionsMocks } from './extensions.mock.ts';
import { createSupervisorStatusMocks } from './supervisor-status.mock.ts';
import { createSshTargetsMocks } from './ssh-targets.mock.ts';
import { createOnlineReposMocks } from './online-repos.mock.ts';
import { createProgressMocks } from './progress.mock.ts';
import { createStartersMocks } from './starters.mock.ts';
import { createMergeChecksMocks } from './merge-checks.mock.ts';
import { createRoomMocks } from './room.mock.ts';
import { createEvaluationsMocks } from './evaluations.mock.ts';
import { createCheckBudgetMocks } from './check-budget.mock.ts';
import { createProjectFoldersMocks } from './project-folders.mock.ts';
import { createMcpServersMocks } from './mcp-servers.mock.ts';
import { createBestOfNMocks } from './best-of-n.mock.ts';
import { createProjectMembersMocks } from './project-members.mock.ts';
import { createAreasMocks } from './areas.mock.ts';
import { createKnowledgeIndexMocks } from './knowledge-index.mock.ts';
import { createAppLinkMocks } from './app-link.mock.ts';
import { createTestsFirstMocks } from './tests-first.mock.ts';
import { createSessionTerminalMocks } from './session-terminal.mock.ts';
import { createChatHarnessesMocks } from './chat-harnesses.mock.ts';
import { createQualityMocks } from './quality.mock.ts';
import { createAcceptanceMocks } from './acceptance.mock.ts';
import { createCodeReviewMocks } from './code-review.mock.ts';
import { createSchedulesMocks } from './schedules.mock.ts';
import { createShadowMocks } from './shadow.mock.ts';
import { createDependencyWatchMocks } from './dependency-watch.mock.ts';
import { createSwarmMocks } from './swarm.mock.ts';
import { createAuditMocks } from './audit.mock.ts';
import { createStorageLimitsMocks } from './storage-limits.mock.ts';
import { createSpendMocks } from './spend.mock.ts';
import { createCredentialsMocks } from './credentials.mock.ts';
import { createCodeHomeMocks } from './code-home.mock.ts';
import { createDirectoryMocks } from './directory.mock.ts';
import { createOrganizationsMocks } from './organizations.mock.ts';
import { createDatabasesMocks } from './databases.mock.ts';
// @gen:mock-data-imports

/** The seed the app uses unless a test asks for another. */
export const DEFAULT_MOCK_SEED = 1;

export function createMockDataset(seed: number) {
  const core = createCoreMockDataset(seed);
  return {
    ...core,
    /** Variants per endpoint (the scenario grammar's `endpointId:variant` addresses these). */
    endpoints: {
      ...core.endpoints,
      ...createLabMocks(seed),
      ...createFilesMocks(),
      ...createDocumentsMocks(),
      ...createImagesMocks(),
      ...createProjectsMocks(),
      ...createSharingMocks(),
      ...createAppsMocks(),
      ...createAgentsMocks(),
      ...createHelpMocks(),
      ...createMemoryMocks(),
      ...createCapabilityGapsMocks(),
      ...createCredentialsMocks(),
      ...createGovernanceMocks(),
      ...createAttentionInboxMocks(),
      ...createKnowledgeMocks(),
      ...createWorkflowsMocks(),
      ...createCodeMocks(),
      ...createIntegrationsMocks(),
      ...createApprovalsMocks(),
      ...createModelsMocks(),
      ...createAccountsMocks(),
      ...createLedgerMocks(),
      ...createFleetMocks(),
      ...createImportsMocks(),
      ...createClaudeTransferMocks(),
      ...createPreviewsMocks(),
      ...createMachinesMocks(),
      ...createTaskReviewMocks(),
      ...createAutomationsMocks(),
      ...createMcpMocks(),
      ...createIncidentsMocks(),
      ...createRunsMocks(),
      ...createDoneDefinitionsMocks(),
      ...createProjectDocumentsMocks(),
      ...createExtensionsMocks(),
      ...createSupervisorStatusMocks(),
      ...createSshTargetsMocks(),
      ...createOnlineReposMocks(),
      ...createProgressMocks(),
      ...createCoEditingMocks(),
      ...createStartersMocks(),
      ...createMergeChecksMocks(),
      ...createRoomMocks(),
      ...createEvaluationsMocks(),
      ...createCheckBudgetMocks(),
      ...createProjectFoldersMocks(),
      ...createMcpServersMocks(),
      ...createBestOfNMocks(),
      ...createProjectMembersMocks(),
      ...createAreasMocks(),
      ...createKnowledgeIndexMocks(),
      ...createAppLinkMocks(),
      ...createTestsFirstMocks(),
      ...createSessionTerminalMocks(),
      ...createChatHarnessesMocks(),
      ...createQualityMocks(),
      ...createAcceptanceMocks(),
      ...createCodeReviewMocks(),
      ...createSchedulesMocks(),
      ...createShadowMocks(),
      ...createDependencyWatchMocks(),
      ...createSwarmMocks(),
      ...createAuditMocks(),
      ...createStorageLimitsMocks(),
      ...createSpendMocks(),
      ...createCodeHomeMocks(),
      ...createDirectoryMocks(),
      ...createOrganizationsMocks(),
      ...createDatabasesMocks(),
      // @gen:mock-data
    } satisfies Readonly<Record<EndpointId, unknown>>,
  };
}

export type MockDataset = ReturnType<typeof createMockDataset>;
