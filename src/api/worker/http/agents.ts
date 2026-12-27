/** Agents over HTTP: the zod schemas HttpBackend validates the answers with (each infers its contract type). */
import * as z from 'zod';
import type {
  AgentRunStatus,
  AgentRunStepStatus,
  ConnectorAuthMethod,
  ConnectorStatus,
  ImportSource,
  KnowledgeDocumentStatus,
  LaneStatus,
  PromptVisibility,
  TestJobStatus,
  ToolPermission,
  agentsApi,
} from '../../contract/index.ts';
import { PERMISSION_MODES } from '../../../../packages/tool-host/src/protocol/permissions.ts';
import { apiErrorBodySchema, count, cursorPageSchema, exactPartial, id, timestamp } from '../schemas.ts';
import { conversationPageSchema } from './chat.ts';
import type { HttpRoutesFor } from './types.ts';
import { attachmentSchema } from './uploads.ts';
import { KNOWLEDGE_INDEX_STATES, LANE_MERGE_STATES } from '../../contract/index.ts';
import { knowledgeIndexStatusSchema } from './knowledge-index.ts';

const ENUMS = {
  runStatus: ['queued', 'running', 'succeeded', 'failed', 'cancelled'] as const satisfies readonly AgentRunStatus[],
  stepStatus: ['pending', 'running', 'done', 'failed', 'skipped'] as const satisfies readonly AgentRunStepStatus[],
  visibility: ['private', 'shared'] as const satisfies readonly PromptVisibility[],
  authMethod: ['none', 'oauth', 'api_key'] as const satisfies readonly ConnectorAuthMethod[],
  connectorStatus: ['connected', 'needs_auth', 'error', 'disabled'] as const satisfies readonly ConnectorStatus[],
  permission: ['allow', 'ask', 'deny'] as const satisfies readonly ToolPermission[],
  documentStatus: ['queued', 'indexing', 'ready', 'failed'] as const satisfies readonly KnowledgeDocumentStatus[],
  importSource: ['chatgpt', 'claude'] as const satisfies readonly ImportSource[],
  laneStatus: [
    'active',
    'testing',
    'waiting',
    'ready',
    'merging',
    'merged',
    'abandoned',
  ] as const satisfies readonly LaneStatus[],
  laneMergeState: LANE_MERGE_STATES,
  testJobStatus: [
    'queued',
    'running',
    'passed',
    'failed',
    'error',
    'cancelled',
  ] as const satisfies readonly TestJobStatus[],
} as const;

const fraction = z.number().min(0).max(1);
const ids = z.array(id).readonly();

export const deletedRecordSchema = z.object({ id }).readonly();

// ── runs ──

export const agentRunStepSchema = z
  .object({
    id,
    title: z.string(),
    status: z.enum(ENUMS.stepStatus),
    startedAt: timestamp.nullable(),
    finishedAt: timestamp.nullable(),
  })
  .readonly();

export const agentRunSchema = z
  .object({
    id,
    title: z.string(),
    prompt: z.string(),
    status: z.enum(ENUMS.runStatus),
    progress: fraction,
    steps: z.array(agentRunStepSchema).readonly(),
    assistantId: id.nullable(),
    createdAt: timestamp,
    startedAt: timestamp.nullable(),
    finishedAt: timestamp.nullable(),
    result: z.object({ summary: z.string(), conversationId: id }).readonly().nullable(),
    error: apiErrorBodySchema.nullable(),
    taskId: id.nullable(),
  })
  .readonly();

export const agentRunListSchema = z.object({ runs: z.array(agentRunSchema).readonly() }).readonly();

export const startAgentRunRequestSchema = z
  .object({ prompt: z.string().min(1), title: z.string().exactOptional(), assistantId: id.exactOptional() })
  .readonly();

// ── assistants ──

const assistantInputShape = {
  name: z.string().min(1),
  description: z.string(),
  instructions: z.string(),
  modelId: id.nullable(),
  toolIds: ids,
  knowledgeBaseIds: ids,
};

export const assistantSchema = z
  .object({ id, ...assistantInputShape, createdAt: timestamp, updatedAt: timestamp })
  .readonly();
export const assistantListSchema = z.object({ assistants: z.array(assistantSchema).readonly() }).readonly();
export const assistantInputSchema = z.object(assistantInputShape).readonly();
export const assistantPatchSchema = z.object(exactPartial(assistantInputShape)).readonly();

// ── prompts ──

const promptInputShape = { title: z.string().min(1), body: z.string().min(1), visibility: z.enum(ENUMS.visibility) };

export const savedPromptSchema = z
  .object({ id, ...promptInputShape, shareUrl: z.string().min(1).nullable(), updatedAt: timestamp })
  .readonly();
export const promptListSchema = z.object({ prompts: z.array(savedPromptSchema).readonly() }).readonly();
export const promptInputSchema = z.object(promptInputShape).readonly();
export const promptPatchSchema = z.object(exactPartial(promptInputShape)).readonly();

// ── memory and personalization ──

export const memoryItemSchema = z
  .object({ id, text: z.string(), createdAt: timestamp, updatedAt: timestamp, sourceConversationId: id.nullable() })
  .readonly();
export const memoryListSchema = z.object({ memories: z.array(memoryItemSchema).readonly() }).readonly();
export const memoryPatchSchema = z.object({ text: z.string().min(1) }).readonly();
export const clearMemoriesResultSchema = z.object({ deletedCount: count }).readonly();

export const personalizationSchema = z
  .object({
    aboutYou: z.string(),
    responseStyle: z.string(),
    useMemory: z.boolean(),
    reviewerRules: z.string(),
    reviewerStrictness: z.enum(['relaxed', 'balanced', 'strict']),
    updatedAt: timestamp,
  })
  .readonly();
export const personalizationPatchSchema = z
  .object(
    exactPartial({
      aboutYou: z.string(),
      responseStyle: z.string(),
      useMemory: z.boolean(),
      reviewerRules: z.string().max(2000),
      reviewerStrictness: z.enum(['relaxed', 'balanced', 'strict']),
    }),
  )
  .readonly();

// ── connectors and tools ──

export const toolSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('builtin') }).readonly(),
  z.object({ kind: z.literal('connector'), connectorId: id, connectorName: z.string() }).readonly(),
]);

export const toolInfoSchema = z
  .object({
    id,
    name: z.string().min(1),
    title: z.string(),
    description: z.string(),
    source: toolSourceSchema,
    permission: z.enum(ENUMS.permission),
    readOnly: z.boolean(),
  })
  .readonly();
export const toolListSchema = z.object({ tools: z.array(toolInfoSchema).readonly() }).readonly();
export const setToolPermissionRequestSchema = z.object({ permission: z.enum(ENUMS.permission) }).readonly();

const connectorShape = {
  id,
  name: z.string(),
  url: z.string().min(1),
  authMethod: z.enum(ENUMS.authMethod),
  status: z.enum(ENUMS.connectorStatus),
  enabled: z.boolean(),
  toolCount: count,
  lastError: apiErrorBodySchema.nullable(),
  createdAt: timestamp,
};

export const connectorSchema = z.object(connectorShape).readonly();
export const connectorListSchema = z.object({ connectors: z.array(connectorSchema).readonly() }).readonly();
export const connectorDetailsSchema = z
  .object({ ...connectorShape, tools: z.array(toolInfoSchema).readonly() })
  .readonly();
export const createConnectorRequestSchema = z
  .object({ name: z.string().min(1), url: z.url({ protocol: /^https$/ }), authMethod: z.enum(ENUMS.authMethod) })
  .readonly();
export const connectorPatchSchema = z
  .object(exactPartial({ name: z.string().min(1), enabled: z.boolean() }))
  .readonly();
export const connectorAuthorizationSchema = z
  .object({ authorizationUrl: z.url({ protocol: /^https$/ }), expiresAt: timestamp })
  .readonly();

// ── conversation context ──

export const contextSourceSchema = z
  .object({ id, name: z.string(), enabled: z.boolean(), available: z.boolean() })
  .readonly();
const permissionModeSchema = z.enum(PERMISSION_MODES);
export const conversationAgentSchema = z
  .object({
    sessionId: id.nullable(),
    permissionMode: permissionModeSchema,
    modes: z.array(permissionModeSchema).readonly(),
    tools: z.array(z.object({ name: z.string(), description: z.string() }).readonly()).readonly(),
    projectless: z.boolean().exactOptional(),
  })
  .readonly();
const contextFields = {
  useMemory: z.boolean(),
  memoryAvailable: z.boolean(),
  connectors: z.array(contextSourceSchema).readonly(),
  knowledgeBases: z.array(contextSourceSchema).readonly(),
  agent: conversationAgentSchema.exactOptional(),
};
export const conversationContextSchema = z.object({ conversationId: id, ...contextFields }).readonly();
export const newConversationContextSchema = z.object(contextFields).readonly();
export const newConversationContextQuerySchema = z
  .object({
    temporary: z.union([z.boolean(), z.enum(['true', 'false']).transform((value) => value === 'true')]).exactOptional(),
  })
  .readonly();
export const conversationContextPatchSchema = z
  .object(
    exactPartial({
      useMemory: z.boolean(),
      connectorIds: ids,
      knowledgeBaseIds: ids,
      permissionMode: permissionModeSchema,
    }),
  )
  .readonly();

// ── spaces ──

const spaceInputShape = { name: z.string().min(1), description: z.string(), instructions: z.string() };
const spaceShape = {
  id,
  ...spaceInputShape,
  fileCount: count,
  conversationCount: count,
  createdAt: timestamp,
  updatedAt: timestamp,
};

export const spaceSchema = z.object(spaceShape).readonly();
export const spaceFileSchema = z.object({ id, attachment: attachmentSchema, addedAt: timestamp }).readonly();
export const spaceDetailsSchema = z.object({ ...spaceShape, files: z.array(spaceFileSchema).readonly() }).readonly();
export const spaceListSchema = z.object({ spaces: z.array(spaceSchema).readonly() }).readonly();
export const spaceInputSchema = z.object(spaceInputShape).readonly();
export const spacePatchSchema = z.object(exactPartial(spaceInputShape)).readonly();
export const addUploadRequestSchema = z.object({ attachmentId: id }).readonly();

// ── knowledge ──

export const knowledgeDocumentSchema = z
  .object({
    id,
    name: z.string(),
    mimeType: z.string(),
    sizeBytes: count,
    status: z.enum(ENUMS.documentStatus),
    progress: fraction,
    chunkCount: count.nullable(),
    addedAt: timestamp,
    error: apiErrorBodySchema.nullable(),
  })
  .readonly();

const knowledgeBaseIndexSummarySchema = z
  .object({
    status: z.enum(KNOWLEDGE_INDEX_STATES),
    filesIndexed: count,
    filesPending: count,
    filesSkipped: count,
  })
  .readonly();

const knowledgeBaseShape = {
  id,
  name: z.string(),
  description: z.string(),
  documentCount: count,
  readyCount: count,
  index: knowledgeBaseIndexSummarySchema.exactOptional(),
  createdAt: timestamp,
  updatedAt: timestamp,
};

export const knowledgeBaseSchema = z.object(knowledgeBaseShape).readonly();
export const knowledgeBaseDetailsSchema = z
  .object({
    ...knowledgeBaseShape,
    documents: z.array(knowledgeDocumentSchema).readonly(),
    codeIndex: knowledgeIndexStatusSchema.exactOptional(),
  })
  .readonly();
export const knowledgeBaseListSchema = z.object({ knowledgeBases: z.array(knowledgeBaseSchema).readonly() }).readonly();
export const knowledgeBaseInputSchema = z.object({ name: z.string().min(1), description: z.string() }).readonly();

// ── import ──

export const importedConversationSchema = z
  .object({
    sourceId: z.string().min(1),
    title: z.string(),
    createdAt: timestamp.nullable(),
    messages: z
      .array(
        z
          .object({ role: z.enum(['user', 'assistant']), content: z.string(), createdAt: timestamp.nullable() })
          .readonly(),
      )
      .readonly(),
  })
  .readonly();
export const importConversationsRequestSchema = z
  .object({ source: z.enum(ENUMS.importSource), conversations: z.array(importedConversationSchema).readonly() })
  .readonly();
export const importConversationsResultSchema = z
  .object({ importedCount: count, skippedCount: count, conversationIds: ids })
  .readonly();

// ── lanes and blame (A2.21, A2.30) ──

export const laneWorkerSchema = z
  .object({ kind: z.enum(['session', 'subagent', 'person']), id, name: z.string() })
  .readonly();
export const laneOverlapSchema = z
  .object({ laneId: id, title: z.string(), paths: z.array(z.string()).readonly() })
  .readonly();
export const laneSummarySchema = z
  .object({
    id,
    projectId: id,
    title: z.string(),
    branch: z.string().min(1),
    base: z.string().min(1),
    mode: z.enum(PERMISSION_MODES),
    claims: z.array(z.string()).readonly(),
    status: z.enum(ENUMS.laneStatus),
    ahead: count.nullable(),
    behind: count.nullable(),
    workers: z.array(laneWorkerSchema).readonly(),
    sessionIds: ids,
    testState: z.enum(ENUMS.testJobStatus).nullable(),
    overlaps: z.array(laneOverlapSchema).readonly(),
    mergeReady: z.boolean(),
    machineId: id.nullable(),
    mergesItself: z.boolean(),
    merge: z
      .object({
        state: z.enum(ENUMS.laneMergeState),
        reason: z.string().nullable(),
        files: z.array(z.string()).readonly(),
        commit: z.string().nullable(),
      })
      .readonly(),
    updatedAt: timestamp,
  })
  .readonly();
export const laneListSchema = cursorPageSchema(laneSummarySchema);
export const codeBlameSchema = z
  .object({
    path: z.string().min(1),
    line: z.number().int().min(1),
    commit: z.string().nullable(),
    sessionId: id.nullable(),
    model: z.string().nullable(),
    reviewer: z.string().nullable(),
    laneId: id.nullable(),
    coAuthors: z.array(z.object({ name: z.string(), email: z.string() }).readonly()).readonly(),
  })
  .readonly();

// @gen:schemas

export const agentsHttp = {
  listAgentRuns: agentRunListSchema,
  getAgentRun: agentRunSchema,
  startAgentRun: agentRunSchema,
  cancelAgentRun: agentRunSchema,
  listAssistants: assistantListSchema,
  createAssistant: assistantSchema,
  updateAssistant: assistantSchema,
  deleteAssistant: deletedRecordSchema,
  listPrompts: promptListSchema,
  createPrompt: savedPromptSchema,
  updatePrompt: savedPromptSchema,
  deletePrompt: deletedRecordSchema,
  listMemories: memoryListSchema,
  updateMemory: memoryItemSchema,
  deleteMemory: deletedRecordSchema,
  clearMemories: clearMemoriesResultSchema,
  getPersonalization: personalizationSchema,
  updatePersonalization: personalizationSchema,
  listConnectors: connectorListSchema,
  getConnector: connectorDetailsSchema,
  createConnector: connectorDetailsSchema,
  updateConnector: connectorDetailsSchema,
  deleteConnector: deletedRecordSchema,
  authorizeConnector: connectorAuthorizationSchema,
  refreshConnector: connectorDetailsSchema,
  listTools: toolListSchema,
  setToolPermission: toolInfoSchema,
  getConversationContext: conversationContextSchema,
  getNewConversationContext: newConversationContextSchema,
  updateConversationContext: conversationContextSchema,
  startConversationAgent: conversationContextSchema,
  listSpaces: spaceListSchema,
  getSpace: spaceDetailsSchema,
  createSpace: spaceDetailsSchema,
  updateSpace: spaceDetailsSchema,
  deleteSpace: deletedRecordSchema,
  addSpaceFile: spaceDetailsSchema,
  removeSpaceFile: spaceDetailsSchema,
  listSpaceConversations: conversationPageSchema,
  listKnowledgeBases: knowledgeBaseListSchema,
  getKnowledgeBase: knowledgeBaseDetailsSchema,
  createKnowledgeBase: knowledgeBaseDetailsSchema,
  deleteKnowledgeBase: deletedRecordSchema,
  addKnowledgeDocument: knowledgeBaseDetailsSchema,
  removeKnowledgeDocument: knowledgeBaseDetailsSchema,
  importConversations: importConversationsResultSchema,
  listCodeLanes: laneListSchema,
  markCodeLaneReady: laneSummarySchema,
  discardCodeLane: laneSummarySchema,
  openCodeSessionLane: laneSummarySchema,
  getCodeBlame: codeBlameSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof agentsApi>;
