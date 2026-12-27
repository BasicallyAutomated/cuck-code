/**
 * The API, composed from one fragment per feature (`src/api/contract/<feature>.ts` exports `<feature>Api`,
 * built with `defineApi`, see ./define.ts). To add a feature's API, import it and add ONE entry to
 * FEATURE_APIS; to remove one, delete both lines. Everything else is derived:
 *  - ENDPOINTS / EndpointId: the REST surface; the ids are also the keys of the dev/e2e mock scenario
 *    grammar (`?mock=<endpointId>:<variant>`, docs/api-contract.md);
 *  - the api.worker RPC methods (src/api/protocol.ts) and the ApiClient type (src/api/client.ts).
 * Endpoint ids and client method names must be unique across features (tests/unit/api/composition.test.ts).
 */
import { authApi } from './auth.ts';
import { chatApi } from './chat.ts';
import type {
  EndpointDef,
  EndpointTable,
  FeatureApi,
  IdsOfKind,
  ParamsOfEndpoint,
  ResultOfEndpoint,
  UnionToIntersection,
} from './define.ts';
import { labApi } from './lab.ts';
import { mediaApi } from './media.ts';
import { notificationsApi } from './notifications.ts';
import { realtimeApi } from './realtime.ts';
import { settingsApi } from './settings.ts';
import { uploadsApi } from './uploads.ts';
import { filesApi } from './files.ts';
import { documentsApi } from './documents.ts';
import { messagingApi } from './messaging.ts';
import { imagesApi } from './images.ts';
import { voiceApi } from './voice.ts';
import { callsApi } from './calls.ts';
import { projectsApi } from './projects.ts';
import { sharingApi } from './sharing.ts';
import { billingApi } from './billing.ts';
import { flagsApi } from './flags.ts';
import { appsApi } from './apps.ts';
import { lifecycleApi } from './lifecycle.ts';
import { agentsApi } from './agents.ts';
import { helpApi } from './help.ts';
import { memoryApi } from './memory.ts';
import { capabilityGapsApi } from './capability-gaps.ts';
import { credentialsApi } from './credentials.ts';
import { governanceApi } from './governance.ts';
import { knowledgeApi } from './knowledge.ts';
import { workflowsApi } from './workflows.ts';
import { displayPreferencesApi } from './display-preferences.ts';
import { moderationApi } from './moderation.ts';
import { codeApi } from './code.ts';
import { integrationsApi } from './integrations.ts';
import { approvalsApi } from './approvals.ts';
import { modelsApi } from './models.ts';
import { accountsApi } from './accounts.ts';
import { ledgerApi } from './ledger.ts';
import { fleetApi } from './fleet.ts';
import { importsApi } from './imports.ts';
import { previewsApi } from './previews.ts';
import { runsApi } from './runs.ts';
import { machinesApi } from './machines.ts';
import { appLinkApi } from './app-link.ts';
import { testsFirstApi } from './tests-first.ts';
import { sessionTerminalApi } from './session-terminal.ts';
import { chatHarnessesApi } from './chat-harnesses.ts';
import { qualityApi } from './quality.ts';
import { acceptanceApi } from './acceptance.ts';
import { codeReviewApi } from './code-review.ts';
import { schedulesApi } from './schedules.ts';
import { shadowApi } from './shadow.ts';
import { dependencyWatchApi } from './dependency-watch.ts';
import { swarmApi } from './swarm.ts';
import { taskReviewApi } from './task-review.ts';
import { automationsApi } from './automations.ts';
import { attentionInboxApi } from './attention-inbox.ts';
import { mcpApi } from './mcp.ts';
import { incidentsApi } from './incidents.ts';
import { doneDefinitionsApi } from './done-definitions.ts';
import { coEditingApi } from './co-editing.ts';
import { projectDocumentsApi } from './project-documents.ts';
import { extensionsApi } from './extensions.ts';
import { supervisorStatusApi } from './supervisor-status.ts';
import { sshTargetsApi } from './ssh-targets.ts';
import { onlineReposApi } from './online-repos.ts';
import { startersApi } from './starters.ts';
import { progressApi } from './progress.ts';
import { mergeChecksApi } from './merge-checks.ts';
import { roomApi } from './room.ts';
import { evaluationsApi } from './evaluations.ts';
import { checkBudgetApi } from './check-budget.ts';
import { projectFoldersApi } from './project-folders.ts';
import { mcpServersApi } from './mcp-servers.ts';
import { bestOfNApi } from './best-of-n.ts';
import { projectMembersApi } from './project-members.ts';
import { areasApi } from './areas.ts';
import { knowledgeIndexApi } from './knowledge-index.ts';
import { auditApi } from './audit.ts';
import { storageLimitsApi } from './storage-limits.ts';
import { claudeTransferApi } from './claude-transfer.ts';
import { spendApi } from './spend.ts';
import { codeHomeApi } from './code-home.ts';
import { directoryApi } from './directory.ts';
import { organizationsApi } from './organizations.ts';
import { databasesApi } from './databases.ts';
// @gen:api-imports

export const FEATURE_APIS = [
  chatApi,
  settingsApi,
  labApi,
  mediaApi,
  notificationsApi,
  authApi,
  uploadsApi,
  realtimeApi,
  filesApi,
  documentsApi,
  messagingApi,
  imagesApi,
  voiceApi,
  callsApi,
  projectsApi,
  sharingApi,
  billingApi,
  flagsApi,
  appsApi,
  lifecycleApi,
  agentsApi,
  helpApi,
  memoryApi,
  capabilityGapsApi,
  credentialsApi,
  governanceApi,
  knowledgeApi,
  workflowsApi,
  displayPreferencesApi,
  moderationApi,
  codeApi,
  integrationsApi,
  approvalsApi,
  modelsApi,
  accountsApi,
  ledgerApi,
  fleetApi,
  importsApi,
  claudeTransferApi,
  previewsApi,
  runsApi,
  machinesApi,
  taskReviewApi,
  automationsApi,
  attentionInboxApi,
  mcpApi,
  incidentsApi,
  doneDefinitionsApi,
  projectDocumentsApi,
  extensionsApi,
  supervisorStatusApi,
  sshTargetsApi,
  onlineReposApi,
  progressApi,
  coEditingApi,
  startersApi,
  mergeChecksApi,
  roomApi,
  evaluationsApi,
  checkBudgetApi,
  projectFoldersApi,
  mcpServersApi,
  bestOfNApi,
  projectMembersApi,
  areasApi,
  knowledgeIndexApi,
  appLinkApi,
  testsFirstApi,
  sessionTerminalApi,
  chatHarnessesApi,
  qualityApi,
  acceptanceApi,
  codeReviewApi,
  schedulesApi,
  shadowApi,
  dependencyWatchApi,
  swarmApi,
  auditApi,
  storageLimitsApi,
  spendApi,
  codeHomeApi,
  directoryApi,
  organizationsApi,
  databasesApi,
  // @gen:feature-apis
] as const satisfies readonly FeatureApi[];

type FeatureApis = (typeof FEATURE_APIS)[number];

export type Endpoints = UnionToIntersection<FeatureApis['endpoints']>;

export const ENDPOINTS = Object.assign({}, ...FEATURE_APIS.map((api) => api.endpoints)) as Endpoints & EndpointTable;

export type EndpointId = Extract<keyof Endpoints, string>;
export const ENDPOINT_IDS = Object.keys(ENDPOINTS) as EndpointId[];

/** Endpoints with a generated RPC method and client method (kind `request`). */
export type RequestEndpointId = IdsOfKind<Endpoints, 'request'>;
export type StreamEndpointId = IdsOfKind<Endpoints, 'stream'>;

/** The parameter object of an endpoint: `{ path?, query?, body? }` (see ./define.ts). */
export type EndpointParams<E extends EndpointId> = ParamsOfEndpoint<Endpoints[E]>;
/** What an endpoint answers (for a stream: its outcome). */
export type EndpointResult<E extends EndpointId> = ResultOfEndpoint<Endpoints[E]>;

/** The row of one endpoint. */
export function endpointDef(id: EndpointId): EndpointDef {
  return ENDPOINTS[id];
}

/** The ApiClient methods every feature contributes (src/api/client.ts adds the core ones). */
export type FeatureClient = UnionToIntersection<
  FeatureApis extends infer A ? (A extends { readonly client?: (tools: never) => infer C } ? C : never) : never
>;
