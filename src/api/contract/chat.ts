/**
 * Chat API: conversations, messages and the reply stream. Types live in ./conversations.ts, ./messages.ts
 * and ./stream.ts; this file is the endpoint table fragment and the client methods.
 */
import type { CursorPage, Id, PageQuery } from './common.ts';
import type {
  Conversation,
  ConversationKind,
  ConversationSummary,
  CreateConversationRequest,
} from './conversations.ts';
import type { MessageCalls } from './message-calls.ts';
import { defineApi, endpoint, type RequestOptions, type StreamHandle, type StreamOptions } from './define.ts';
import type {
  EditMessageRequest,
  FeedbackRating,
  Message,
  RegenerateMessageRequest,
  SendMessageRequest,
} from './messages.ts';

/** What a model is good at or how it is offered; the app maps each to a short label. */
export type ModelTag = 'fast' | 'reasoning' | 'vision' | 'beta';

/** One model the user can pick to answer (`GET /v1/models`). Names and descriptions are server text. */
export interface ModelInfo {
  readonly id: Id;
  readonly name: string;
  readonly description: string;
  readonly tags: readonly ModelTag[];
  /** False: listed but not usable right now (plan limits, an outage); the picker shows it disabled. */
  readonly available: boolean;
  /** Its context window in tokens (the composer's context meter, capability `chat.usage`). */
  readonly contextWindow?: number;
}

/** `GET /v1/models`: the models in display order, and the one used when a request names none. */
export interface ListModelsResult {
  readonly models: readonly ModelInfo[];
  readonly defaultModelId: Id;
}

/** `PATCH /v1/conversations/:conversationId`: rename and/or pin. Absent fields stay as they are. */
export interface UpdateConversationRequest {
  /** A new title (trimmed, non-empty). */
  readonly title?: string;
  readonly pinned?: boolean;
}

/** `DELETE /v1/conversations/:conversationId`: the id of the deleted conversation. */
export interface DeleteConversationResult {
  readonly id: Id;
}

/** `POST …/messages/:messageId/feedback`: the signed-in user's rating of a reply; `value: null` clears it. */
export interface SetMessageFeedbackRequest {
  readonly value: FeedbackRating | null;
  /** Why a thumbs-down (an id the server knows, e.g. `inaccurate`); ignored for thumbs-up and null. */
  readonly reason?: string | null;
}

/** The rating as stored (also on the message: `Message.feedback`). */
export interface SetMessageFeedbackResult {
  readonly messageId: Id;
  readonly value: FeedbackRating | null;
  readonly reason: string | null;
}

/**
 * `POST …/messages/:messageId/select`: makes this version the active one (its siblings share its `parentId`).
 * The answer is the new active path from that position on: the chosen version first, then every message after it,
 * ascending. Their positions continue the chosen version's; the messages that followed the previous version are no
 * longer part of the conversation (they come back when that version is selected again).
 */
export interface SelectMessageVersionResult {
  readonly messages: readonly Message[];
  /** The conversation's message count on the new path. */
  readonly messageCount: number;
}

/**
 * Which conversations a list holds: one kind, or `messenger` — every kind but `assistant` (direct, group and
 * channel conversations: the messenger sections of the list).
 */
export type ConversationKindFilter = ConversationKind | 'messenger';

/** `GET /v1/conversations` query: a page, optionally only the conversations matching `q` (title or text). */
export interface ConversationListQuery extends PageQuery {
  /** Search words (trimmed; empty = no filter). The server decides how it matches. */
  readonly q?: string;
  /** Only conversations of this kind (absent: every kind). */
  readonly kind?: ConversationKindFilter;
}

/**
 * What stopping a reply answers (`stopMessage`: a reply the server runs that this page does not follow, so it has no
 * stream to cancel). `stopped` false: it had already ended on its own (nothing to stop, never an error).
 */
export interface StopMessageResult {
  readonly messageId: Id;
  readonly stopped: boolean;
}

// @gen:types

export const chatApi = defineApi({
  endpoints: {
    listConversations: endpoint
      .get('/v1/conversations')
      .query<ConversationListQuery>()
      .returns<CursorPage<ConversationSummary>>(),
    getConversation: endpoint.get('/v1/conversations/:conversationId').returns<Conversation>(),
    createConversation: endpoint.post('/v1/conversations').body<CreateConversationRequest>().returns<Conversation>(),
    listMessages: endpoint
      .get('/v1/conversations/:conversationId/messages')
      .query<PageQuery>()
      .returns<CursorPage<Message>>(),
    sendMessage: endpoint.post('/v1/conversations/:conversationId/messages').body<SendMessageRequest>().streams(),
    regenerateMessage: endpoint
      .post('/v1/conversations/:conversationId/messages/:messageId/regenerate')
      .body<RegenerateMessageRequest>()
      .streams(),
    cancelMessage: endpoint.post('/v1/conversations/:conversationId/messages/:messageId/cancel').internal<null>(),
    listModels: endpoint.get('/v1/models').returns<ListModelsResult>(),
    updateConversation: endpoint
      .patch('/v1/conversations/:conversationId')
      .body<UpdateConversationRequest>()
      .returns<Conversation>(),
    deleteConversation: endpoint.delete('/v1/conversations/:conversationId').returns<DeleteConversationResult>(),
    setMessageFeedback: endpoint
      .post('/v1/conversations/:conversationId/messages/:messageId/feedback')
      .body<SetMessageFeedbackRequest>()
      .returns<SetMessageFeedbackResult>(),
    selectMessageVersion: endpoint
      .post('/v1/conversations/:conversationId/messages/:messageId/select')
      .returns<SelectMessageVersionResult>(),
    editMessage: endpoint
      .post('/v1/conversations/:conversationId/messages/:messageId/edit')
      .body<EditMessageRequest>()
      .streams(),
    /** Every AI call made for an assistant reply (its info line): router, coder steps, reviewer, fallbacks, cost. */
    getMessageCalls: endpoint
      .get('/v1/conversations/:conversationId/messages/:messageId/calls')
      .returns<MessageCalls>(),
    /** Stops a reply by its id (it ends at its next boundary, stored as stopped); the stream's own cancel is internal. */
    stopMessage: endpoint
      .post('/v1/conversations/:conversationId/messages/:messageId/stop')
      .returns<StopMessageResult>(),
    // @gen:endpoints
  },
  client: ({ request, stream }) => ({
    listConversations: (query: ConversationListQuery, options?: RequestOptions) =>
      request('listConversations', { query }, options),
    getConversation: (conversationId: Id, options?: RequestOptions) =>
      request('getConversation', { path: { conversationId } }, options),
    createConversation: (body: CreateConversationRequest, options?: RequestOptions) =>
      request('createConversation', { body }, options),
    listMessages: (conversationId: Id, query: PageQuery, options?: RequestOptions) =>
      request('listMessages', { path: { conversationId }, query }, options),
    /** Streams the reply: lifecycle events reach `options.onEvent`; deltas go straight to markdown.worker. */
    sendMessage: (conversationId: Id, body: SendMessageRequest, options: StreamOptions): StreamHandle =>
      stream({ kind: 'send', conversationId, request: body }, body.assistantClientMessageId, options),
    /** Replaces an assistant reply (it keeps its position). */
    regenerateMessage: (
      conversationId: Id,
      messageId: Id,
      body: RegenerateMessageRequest,
      options: StreamOptions,
    ): StreamHandle =>
      stream({ kind: 'regenerate', conversationId, messageId, request: body }, body.assistantClientMessageId, options),
    listModels: (options?: RequestOptions) => request('listModels', {}, options),
    updateConversation: (conversationId: Id, body: UpdateConversationRequest, options?: RequestOptions) =>
      request('updateConversation', { path: { conversationId }, body }, options),
    deleteConversation: (conversationId: Id, options?: RequestOptions) =>
      request('deleteConversation', { path: { conversationId } }, options),
    setMessageFeedback: (
      conversationId: Id,
      messageId: Id,
      body: SetMessageFeedbackRequest,
      options?: RequestOptions,
    ) => request('setMessageFeedback', { path: { conversationId, messageId }, body }, options),
    selectMessageVersion: (conversationId: Id, messageId: Id, options?: RequestOptions) =>
      request('selectMessageVersion', { path: { conversationId, messageId } }, options),
    /**
     * Edits a user message: the server keeps the original as a sibling version, puts the edited copy in its place
     * (same position), drops what followed it from the active path and streams a new reply after it.
     */
    editMessage: (conversationId: Id, messageId: Id, body: EditMessageRequest, options: StreamOptions): StreamHandle =>
      stream({ kind: 'edit', conversationId, messageId, request: body }, body.assistantClientMessageId, options),
    /** The AI calls one assistant reply ran through (exact by its id; older rows by time, marked approximate). */
    getMessageCalls: (conversationId: Id, messageId: Id, options?: RequestOptions) =>
      request('getMessageCalls', { path: { conversationId, messageId } }, options),
    /** Stops a reply this page does not follow (one it streams stops through its handle's cancel). */
    stopMessage: (conversationId: Id, messageId: Id, options?: RequestOptions) =>
      request('stopMessage', { path: { conversationId, messageId } }, options),
    // @gen:client
  }),
});
