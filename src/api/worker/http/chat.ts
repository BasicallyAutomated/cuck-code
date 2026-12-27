/** Chat over HTTP: schemas for conversations, messages and stream events, and the request routes. */
import * as z from 'zod';
import { messageCallsSchema } from './message-calls.ts';
import type {
  ConversationKind,
  AppPartAction,
  DocumentPartAction,
  FeedbackRating,
  ModelTag,
  MessagePartType,
  MessageRole,
  MessageStatus,
  ParticipantRole,
  PersonKind,
  Presence,
  ResearchProgressPart,
  ResearchSource,
  SafetyAction,
  SafetyLevel,
  StreamEventType,
  chatApi,
} from '../../contract/index.ts';
import { apiErrorBodySchema, count, cursorPageSchema, id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';
import { AGENT_PART_SCHEMAS, codeToolCallSchema } from './agent-parts.ts';
import { CALL_ENUMS } from './calls.ts';
import { approvalRequestSchema } from './approvals.ts';
import { attachmentSchema } from './uploads.ts';

const ENUMS = {
  role: ['user', 'assistant'] as const satisfies readonly MessageRole[],
  status: ['complete', 'streaming', 'stopped', 'error'] as const satisfies readonly MessageStatus[],
  authorKind: ['user', 'assistant', 'system'] as const satisfies readonly ('user' | 'assistant' | 'system')[],
  conversationKind: ['assistant', 'direct', 'group', 'channel'] as const satisfies readonly ConversationKind[],
  presence: ['online', 'away', 'busy', 'offline'] as const satisfies readonly Presence[],
  personKind: ['user', 'assistant'] as const satisfies readonly PersonKind[],
  participantRole: ['owner', 'admin', 'member'] as const satisfies readonly ParticipantRole[],
  modelTag: ['fast', 'reasoning', 'vision', 'beta'] as const satisfies readonly ModelTag[],
  feedback: ['up', 'down'] as const satisfies readonly FeedbackRating[],
  documentAction: ['created', 'edited'] as const satisfies readonly DocumentPartAction[],
  appAction: ['created', 'updated'] as const satisfies readonly AppPartAction[],
  safetyLevel: ['low', 'medium', 'high'] as const satisfies readonly SafetyLevel[],
  safetyAction: ['none', 'warn', 'blur', 'withhold'] as const satisfies readonly SafetyAction[],
  researchStatus: [
    'running',
    'done',
    'cancelled',
    'failed',
  ] as const satisfies readonly ResearchProgressPart['status'][],
  researchSourceStatus: ['queued', 'reading', 'read', 'skipped'] as const satisfies readonly ResearchSource['status'][],
} as const;

const PART = {
  text: 'text',
  thinking: 'thinking',
  toolCall: 'tool_call',
  toolResult: 'tool_result',
  citation: 'citation',
  attachment: 'attachment',
  document: 'document',
  imageGeneration: 'image_generation',
  call: 'call',
  app: 'app',
  approvalRequest: 'approval_request',
  researchProgress: 'research_progress',
  compaction: 'compaction',
} as const satisfies Readonly<Record<string, MessagePartType>>;

const EVENT = {
  accepted: 'message.accepted',
  created: 'message.created',
  delta: 'message.delta',
  part: 'message.part',
  completed: 'message.completed',
  stopped: 'message.stopped',
  error: 'message.error',
  toolRequest: 'tool.request',
  activity: 'message.activity',
} as const satisfies Readonly<Record<string, StreamEventType>>;

const DISCRIMINATOR = { part: 'type', event: 'type' } as const;

const personShape = {
  id,
  kind: z.enum(ENUMS.personKind),
  displayName: z.string(),
  avatarUrl: z.string().min(1).nullable(),
  presence: z.enum(ENUMS.presence),
};

export const personSchema = z.object(personShape).readonly();
export const participantSchema = z.object({ ...personShape, role: z.enum(ENUMS.participantRole) }).readonly();

const summaryShape = {
  id,
  kind: z.enum(ENUMS.conversationKind),
  title: z.string(),
  preview: z.string(),
  updatedAt: timestamp,
  messageCount: count,
  participants: z.array(participantSchema).readonly(),
  unreadCount: count,
  pinned: z.boolean(),
  lastReadMessageId: id.nullable(),
  session: z.object({ id, imported: z.boolean() }).readonly().exactOptional(),
};

export const conversationSummarySchema = z.object(summaryShape).readonly();
export const conversationUsageSchema = z
  .object({
    contextTokens: count,
    contextWindow: count,
    inputTokens: count,
    outputTokens: count,
    costMicros: count.nullable(),
    currency: z.string().length(3),
  })
  .readonly();

export const conversationSchema = z
  .object({
    ...summaryShape,
    createdAt: timestamp,
    temporary: z.boolean().exactOptional(),
    assistantId: id.exactOptional(),
    spaceId: id.exactOptional(),
    usage: conversationUsageSchema.exactOptional(),
  })
  .readonly();

export const messagePartSchema = z.discriminatedUnion(DISCRIMINATOR.part, [
  z.object({ type: z.literal(PART.text), text: z.string() }).readonly(),
  z
    .object({
      type: z.literal(PART.thinking),
      text: z.string(),
      durationMs: count.exactOptional(),
      clipped: count.exactOptional(),
    })
    .readonly(),
  z
    .object({ type: z.literal(PART.toolCall), id, name: z.string(), input: z.string(), clipped: count.exactOptional() })
    .readonly(),
  z
    .object({
      type: z.literal(PART.toolResult),
      toolCallId: id,
      output: z.string(),
      isError: z.boolean(),
      clipped: count.exactOptional(),
    })
    .readonly(),
  z
    .object({
      type: z.literal(PART.citation),
      id,
      title: z.string(),
      url: z.string(),
      snippet: z.string().exactOptional(),
    })
    .readonly(),
  z.object({ type: z.literal(PART.attachment), attachment: attachmentSchema }).readonly(),
  z
    .object({
      type: z.literal(PART.document),
      documentId: id,
      action: z.enum(ENUMS.documentAction),
      title: z.string(),
      version: z.number().int().positive(),
      summary: z.string(),
    })
    .readonly(),
  z
    .object({
      type: z.literal(PART.app),
      appId: id,
      action: z.enum(ENUMS.appAction),
      title: z.string(),
      version: z.number().int().positive(),
      summary: z.string(),
    })
    .readonly(),
  z.object({ type: z.literal(PART.imageGeneration), generationId: id, prompt: z.string() }).readonly(),
  z
    .object({
      type: z.literal(PART.call),
      callId: id,
      media: z.enum(CALL_ENUMS.media),
      outcome: z.enum(CALL_ENUMS.outcome),
      callerId: id,
      durationMs: count.exactOptional(),
    })
    .readonly(),
  z.object({ type: z.literal(PART.approvalRequest), approval: approvalRequestSchema }).readonly(),
  z
    .object({
      type: z.literal(PART.compaction),
      at: z.string(),
      tokensBefore: count.nullable(),
      tokensAfter: count.nullable(),
      focus: z.string().nullable(),
      trigger: z.enum(['manual', 'automatic']),
      engine: z.literal('claude-code').exactOptional(),
    })
    .readonly(),
  z
    .object({
      type: z.literal(PART.researchProgress),
      id,
      runId: id,
      title: z.string(),
      step: z.string(),
      status: z.enum(ENUMS.researchStatus),
      sources: z
        .array(
          z.object({ id, title: z.string(), url: z.string(), status: z.enum(ENUMS.researchSourceStatus) }).readonly(),
        )
        .readonly(),
      sourcesPlanned: count.nullable(),
    })
    .readonly(),
  ...AGENT_PART_SCHEMAS,
]);

export const reactionSummarySchema = z
  .object({ emoji: z.string().min(1), count: z.number().int().positive(), reactedByMe: z.boolean() })
  .readonly();

export const messageSchema = z
  .object({
    id,
    clientMessageId: z.string().min(1).exactOptional(),
    conversationId: id,
    role: z.enum(ENUMS.role),
    content: z.string(),
    status: z.enum(ENUMS.status),
    position: z.number().int().positive(),
    createdAt: timestamp,
    replacesMessageId: id.exactOptional(),
    replyId: z.string().min(1).exactOptional(),
    error: apiErrorBodySchema.exactOptional(),
    author: z
      .object({ kind: z.enum(ENUMS.authorKind), id })
      .readonly()
      .exactOptional(),
    parts: z.array(messagePartSchema).readonly().exactOptional(),
    editedAt: timestamp.exactOptional(),
    parentId: id.exactOptional(),
    versions: z
      .object({ ids: z.array(id).readonly(), index: count })
      .readonly()
      .exactOptional(),
    reactions: z.array(reactionSummarySchema).readonly().exactOptional(),
    replyToId: id.exactOptional(),
    threadId: id.exactOptional(),
    thread: z.object({ replyCount: count, lastReplyAt: timestamp }).readonly().exactOptional(),
    model: id.exactOptional(),
    feedback: z
      .object({ value: z.enum(ENUMS.feedback), reason: z.string().nullable() })
      .readonly()
      .exactOptional(),
    deletedAt: timestamp.exactOptional(),
    usage: z
      .object({ inputTokens: count, outputTokens: count, costMicros: count.nullable() })
      .readonly()
      .exactOptional(),
    safety: z
      .object({
        level: z.enum(ENUMS.safetyLevel),
        categories: z.array(z.string().min(1)).readonly(),
        action: z.enum(ENUMS.safetyAction),
      })
      .readonly()
      .exactOptional(),
    notes: z.array(z.string().max(2000)).readonly().exactOptional(),
  })
  .readonly();

export const createConversationRequestSchema = z
  .object({
    title: z.string().exactOptional(),
    kind: z.enum(ENUMS.conversationKind).exactOptional(),
    participantIds: z.array(id).readonly().exactOptional(),
    temporary: z.boolean().exactOptional(),
    assistantId: id.exactOptional(),
    spaceId: id.exactOptional(),
  })
  .readonly();

export const sendMessageRequestSchema = z
  .object({
    clientMessageId: z.string().min(1),
    assistantClientMessageId: z.string().min(1),
    content: z.string(),
    attachmentIds: z.array(id).readonly().exactOptional(),
    replyToId: id.exactOptional(),
    modelId: id.exactOptional(),
    documentId: id.exactOptional(),
  })
  .readonly();

export const regenerateMessageRequestSchema = z
  .object({ assistantClientMessageId: z.string().min(1), modelId: id.exactOptional() })
  .readonly();

/** What a running reply is doing between its parts (src/api/contract/stream.ts `ReplyActivity`). */
export const replyActivitySchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('model'),
      since: timestamp,
      note: z.enum(['model-starting', 'model-busy']).exactOptional(),
      detail: z.string().min(1).exactOptional(),
    })
    .readonly(),
  z
    .object({
      kind: z.literal('writing_tool'),
      since: timestamp,
      tool: z.string().min(1),
      target: z.string().nullable(),
    })
    .readonly(),
  z.object({ kind: z.literal('reviewing'), since: timestamp, target: z.string() }).readonly(),
  z.object({ kind: z.literal('compacting'), since: timestamp }).readonly(),
  z
    .object({
      kind: z.literal('running_tool'),
      since: timestamp,
      callId: z.string().min(1),
      tool: z.string().min(1),
      target: z.string(),
      timeoutMs: z.number().nullable(),
    })
    .readonly(),
]);

export const streamEventSchema = z.discriminatedUnion(DISCRIMINATOR.event, [
  z.object({ type: z.literal(EVENT.accepted), message: messageSchema }).readonly(),
  z.object({ type: z.literal(EVENT.created), message: messageSchema }).readonly(),
  z.object({ type: z.literal(EVENT.delta), messageId: id, seq: count, delta: z.string() }).readonly(),
  z.object({ type: z.literal(EVENT.part), messageId: id, index: count, part: messagePartSchema }).readonly(),
  z.object({ type: z.literal(EVENT.completed), message: messageSchema }).readonly(),
  z.object({ type: z.literal(EVENT.stopped), message: messageSchema }).readonly(),
  z.object({ type: z.literal(EVENT.error), messageId: id.nullable(), error: apiErrorBodySchema }).readonly(),
  z.object({ type: z.literal(EVENT.toolRequest), messageId: id, call: codeToolCallSchema }).readonly(),
  z.object({ type: z.literal(EVENT.activity), messageId: id, activity: replyActivitySchema.nullable() }).readonly(),
]);

export const conversationPageSchema = cursorPageSchema(conversationSummarySchema);

/** listConversations' filters (ConversationListQuery without the page query, which servers parse their own way). */
export const conversationListFilterSchema = z
  .object({
    q: z.string().exactOptional(),
    kind: z.enum([...ENUMS.conversationKind, 'messenger']).exactOptional(),
  })
  .readonly();
export const messagePageSchema = cursorPageSchema(messageSchema);

export const modelInfoSchema = z
  .object({
    id,
    name: z.string().min(1),
    description: z.string(),
    tags: z.array(z.enum(ENUMS.modelTag)).readonly(),
    available: z.boolean(),
    contextWindow: z.number().int().positive().exactOptional(),
  })
  .readonly();

export const listModelsResultSchema = z
  .object({ models: z.array(modelInfoSchema).readonly(), defaultModelId: id })
  .readonly();

export const updateConversationRequestSchema = z
  .object({ title: z.string().min(1).exactOptional(), pinned: z.boolean().exactOptional() })
  .readonly();

export const deleteConversationResultSchema = z.object({ id }).readonly();

export const setMessageFeedbackResultSchema = z
  .object({ messageId: id, value: z.enum(ENUMS.feedback).nullable(), reason: z.string().nullable() })
  .readonly();

export const setMessageFeedbackRequestSchema = z
  .object({ value: z.enum(ENUMS.feedback).nullable(), reason: z.string().nullable().exactOptional() })
  .readonly();

export const selectMessageVersionResultSchema = z
  .object({ messages: z.array(messageSchema).readonly(), messageCount: count })
  .readonly();

export const editMessageRequestSchema = z
  .object({
    clientMessageId: z.string().min(1),
    assistantClientMessageId: z.string().min(1),
    content: z.string(),
    modelId: id.exactOptional(),
  })
  .readonly();

export const stopMessageResultSchema = z.object({ messageId: id, stopped: z.boolean() }).readonly();

// @gen:schemas

/** Streams (send, regenerate, edit) and their cancel are HttpBackend's core; these are the request endpoints. */
export const chatHttp = {
  listConversations: conversationPageSchema,
  getConversation: conversationSchema,
  createConversation: conversationSchema,
  listMessages: messagePageSchema,
  listModels: listModelsResultSchema,
  updateConversation: conversationSchema,
  deleteConversation: deleteConversationResultSchema,
  setMessageFeedback: setMessageFeedbackResultSchema,
  selectMessageVersion: selectMessageVersionResultSchema,
  getMessageCalls: messageCallsSchema,
  stopMessage: stopMessageResultSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof chatApi>;
