/**
 * Messenger API (capability `messaging`, config/capabilities.ts): what direct, group and channel conversations need
 * beyond the chat API (./chat.ts) they share — conversations are created with `createConversation` (`kind`,
 * `participantIds`, `title`) and listed with `listConversations` (`kind`), messages are read with `listMessages`.
 *
 *  - Posting is a plain request, not a stream: nobody's reply streams back. The answer is the stored message;
 *    other people's messages arrive over realtime (`message.created`). A post is idempotent on its
 *    `clientMessageId`: a retry after a lost answer gets the message the first attempt stored (the outbox retries).
 *  - Thread replies are posted with `threadId` (the root message) and listed per thread; they are not part of the
 *    conversation's timeline, and the root's `thread` summary counts them.
 *  - Reactions, edits and deletes answer the changed state, and reach everyone else as `reaction`,
 *    `message.updated` and `message.deleted` events.
 *  - Read markers: the user's own (`markConversationRead`, which also clears the unread count) and everyone
 *    else's (`listReadMarkers`, then `read` / `delivered` events) for receipts.
 *
 * Remove for good: docs/recipes/remove-messenger-mode.md.
 */
import type { CursorPage, Id, IsoTimestamp, PageQuery } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';
import type { Message, ReactionSummary } from './messages.ts';
import type { Participant, Person } from './people.ts';

/** `POST /v1/conversations/:conversationId/posts`: a message to the conversation (or one of its threads). */
export interface PostMessageRequest {
  /** Client id (UUIDv7): the message's row key, echoed back; also what makes a retried post idempotent. */
  readonly clientMessageId: string;
  /** Markdown. May be empty only when the message carries files (a voice message). */
  readonly content: string;
  /** The message this one quotes. */
  readonly replyToId?: Id;
  /** The thread (its root message) this reply belongs to. */
  readonly threadId?: Id;
  /** Uploaded files (`ApiClient.upload`); they become `attachment` parts. */
  readonly attachmentIds?: readonly Id[];
}

/** `PATCH …/messages/:messageId`: new text for the user's own message. The answer carries `editedAt`. */
export interface UpdateMessageRequest {
  readonly content: string;
}

/** `DELETE …/messages/:messageId`: the deleted message's ids (it stays as a `deletedAt` tombstone). */
export interface DeleteMessageResult {
  readonly conversationId: Id;
  readonly messageId: Id;
  readonly deletedAt: IsoTimestamp;
}

/** `POST …/messages/:messageId/reactions`: add (`reacted: true`) or remove the user's reaction with `emoji`. */
export interface SetReactionRequest {
  /** One emoji (a grapheme cluster). */
  readonly emoji: string;
  readonly reacted: boolean;
}

/** A message's reactions after a change (the full summary, most used first). */
export interface MessageReactions {
  readonly messageId: Id;
  readonly reactions: readonly ReactionSummary[];
}

/** `POST /v1/conversations/:conversationId/read`: everything up to `messageId` has been seen. */
export interface MarkConversationReadRequest {
  readonly messageId: Id;
}

/** The user's read state in a conversation after a change. Markers never move back. */
export interface ReadState {
  readonly conversationId: Id;
  readonly lastReadMessageId: Id | null;
  readonly unreadCount: number;
}

/** How far one other participant has received and read a conversation (receipts). */
export interface ReadMarker {
  readonly personId: Id;
  /** The newest message they have read, or null. */
  readonly readMessageId: Id | null;
  /** The newest message that reached one of their devices, or null. Never behind `readMessageId`. */
  readonly deliveredMessageId: Id | null;
}

/** `GET /v1/conversations/:conversationId/read-markers`: every other participant's markers. */
export interface ReadMarkers {
  readonly conversationId: Id;
  readonly markers: readonly ReadMarker[];
}

/** The audio types `fetchAudio` may answer (HttpBackend asks for and accepts exactly these). */
export const AUDIO_TYPES = ['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/wav'] as const;

export type AudioType = (typeof AUDIO_TYPES)[number];

/** `GET /v1/contacts`: the people the user can start a conversation with, A → Z (the user excluded). */
export interface ListContactsQuery extends PageQuery {
  /** Matches the name (case-insensitive); empty = everyone. */
  readonly q?: string;
}

// @gen:types

export const messagingApi = defineApi({
  endpoints: {
    /** Ascending by display name; a channel's may be long, so it pages like every collection. */
    listParticipants: endpoint
      .get('/v1/conversations/:conversationId/participants')
      .query<PageQuery>()
      .returns<CursorPage<Participant>>(),
    postMessage: endpoint.post('/v1/conversations/:conversationId/posts').body<PostMessageRequest>().returns<Message>(),
    updateMessage: endpoint
      .patch('/v1/conversations/:conversationId/messages/:messageId')
      .body<UpdateMessageRequest>()
      .returns<Message>(),
    deleteMessage: endpoint
      .delete('/v1/conversations/:conversationId/messages/:messageId')
      .returns<DeleteMessageResult>(),
    setReaction: endpoint
      .post('/v1/conversations/:conversationId/messages/:messageId/reactions')
      .body<SetReactionRequest>()
      .returns<MessageReactions>(),
    /** The replies of a thread, ascending (positions count within the thread). */
    listThreadReplies: endpoint
      .get('/v1/conversations/:conversationId/messages/:messageId/thread')
      .query<PageQuery>()
      .returns<CursorPage<Message>>(),
    markConversationRead: endpoint
      .post('/v1/conversations/:conversationId/read')
      .body<MarkConversationReadRequest>()
      .returns<ReadState>(),
    listReadMarkers: endpoint.get('/v1/conversations/:conversationId/read-markers').returns<ReadMarkers>(),
    /** An audio attachment's bytes (a voice message): a Blob on the client, never JSON. */
    fetchAudio: endpoint.get('/v1/attachments/:attachmentId/audio').returns<Blob>(),
    /** Ascending in the reverse of A → Z (like the directory: no cursor = the top of the list). */
    listContacts: endpoint.get('/v1/contacts').query<ListContactsQuery>().returns<CursorPage<Person>>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    listParticipants: (conversationId: Id, query: PageQuery, options?: RequestOptions) =>
      request('listParticipants', { path: { conversationId }, query }, options),
    /** Posts to a direct, group or channel conversation (assistant conversations stream: `sendMessage`). */
    postMessage: (conversationId: Id, body: PostMessageRequest, options?: RequestOptions) =>
      request('postMessage', { path: { conversationId }, body }, options),
    updateMessage: (conversationId: Id, messageId: Id, body: UpdateMessageRequest, options?: RequestOptions) =>
      request('updateMessage', { path: { conversationId, messageId }, body }, options),
    deleteMessage: (conversationId: Id, messageId: Id, options?: RequestOptions) =>
      request('deleteMessage', { path: { conversationId, messageId } }, options),
    setReaction: (conversationId: Id, messageId: Id, body: SetReactionRequest, options?: RequestOptions) =>
      request('setReaction', { path: { conversationId, messageId }, body }, options),
    listThreadReplies: (conversationId: Id, messageId: Id, query: PageQuery, options?: RequestOptions) =>
      request('listThreadReplies', { path: { conversationId, messageId }, query }, options),
    markConversationRead: (conversationId: Id, body: MarkConversationReadRequest, options?: RequestOptions) =>
      request('markConversationRead', { path: { conversationId }, body }, options),
    listReadMarkers: (conversationId: Id, options?: RequestOptions) =>
      request('listReadMarkers', { path: { conversationId } }, options),
    /** A voice message's audio, to play from a blob: URL (CSP `media-src` is self and blob: only). */
    fetchAudio: (attachmentId: Id, options?: RequestOptions) =>
      request('fetchAudio', { path: { attachmentId } }, options),
    /** People to start a conversation with ("New message"). */
    listContacts: (query: ListContactsQuery, options?: RequestOptions) => request('listContacts', { query }, options),
    // @gen:client
  }),
});
