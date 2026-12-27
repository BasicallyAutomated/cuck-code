/**
 * Shared conversations (capability `sharing.conversations`): a conversation's owner creates ONE share link per
 * conversation, chooses what its holders may do (`view` a snapshot, or also `continue` it as their own copy) and
 * who may open it (`org` members only, or `anyone` with the link), changes either later, and revokes it. The link
 * serves a SNAPSHOT: the messages up to the moment it was created or last updated (`snapshotAt`), never later
 * ones. The server enforces the organisation's sharing policy (admin.ts `OrgSettings.sharing`) and the
 * `conversations.share` / `conversations.sharePublic` permissions; opening a revoked link answers `not_found`.
 *
 * App-level (not a tab): chat's Share action manages links; the `shared` tab (no nav entry) shows one.
 */
import type { Id, IsoTimestamp } from './common.ts';
import type { Conversation } from './conversations.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';
import type { Message } from './messages.ts';

/** What a link's holder may do: read the snapshot, or also continue the conversation as their own copy. */
export type ShareAccess = 'view' | 'continue';

/** Who may open the link: signed-in members of the owner's organisation, or anyone who has it. */
export type ShareVisibility = 'org' | 'anyone';

/** A conversation's share link, as its owner manages it. */
export interface ShareLink {
  readonly conversationId: Id;
  /** The opaque, unguessable token in the link's URL (`/shared/<token>`). */
  readonly token: string;
  readonly access: ShareAccess;
  readonly visibility: ShareVisibility;
  readonly createdAt: IsoTimestamp;
  /** The snapshot's moment: messages after it are not shared (an update moves it to now). */
  readonly snapshotAt: IsoTimestamp;
  readonly viewCount: number;
}

/** What GET …/share answers: the live link, or null when the conversation is not shared. */
export interface ConversationShare {
  readonly link: ShareLink | null;
}

/** Creates the link, or changes the live one (and refreshes its snapshot). */
export interface ShareConversationRequest {
  readonly access: ShareAccess;
  readonly visibility: ShareVisibility;
}

/** A shared conversation as a link's holder sees it. Names and text are data. */
export interface SharedConversation {
  readonly token: string;
  readonly title: string;
  readonly sharedByName: string;
  readonly snapshotAt: IsoTimestamp;
  readonly access: ShareAccess;
  /** The snapshot's messages, oldest first (one branch: the one that was showing when it was shared). */
  readonly messages: readonly Message[];
}

export const sharingApi = defineApi({
  endpoints: {
    getConversationShare: endpoint.get('/v1/conversations/:conversationId/share').returns<ConversationShare>(),
    shareConversation: endpoint
      .put('/v1/conversations/:conversationId/share')
      .body<ShareConversationRequest>()
      .returns<ConversationShare>(),
    /** The link stops working at once; a later share creates a new token. */
    unshareConversation: endpoint.delete('/v1/conversations/:conversationId/share').returns<ConversationShare>(),
    getSharedConversation: endpoint.get('/v1/shared/:token').returns<SharedConversation>(),
    /** `continue` links only (`forbidden` otherwise): a new conversation of the user's, holding the snapshot. */
    continueSharedConversation: endpoint.post('/v1/shared/:token/continue').returns<Conversation>(),
  },
  client: ({ request }) => ({
    getConversationShare: (conversationId: Id, options?: RequestOptions) =>
      request('getConversationShare', { path: { conversationId } }, options),
    shareConversation: (conversationId: Id, body: ShareConversationRequest, options?: RequestOptions) =>
      request('shareConversation', { path: { conversationId }, body }, options),
    unshareConversation: (conversationId: Id, options?: RequestOptions) =>
      request('unshareConversation', { path: { conversationId } }, options),
    getSharedConversation: (token: Id, options?: RequestOptions) =>
      request('getSharedConversation', { path: { token } }, options),
    continueSharedConversation: (token: Id, options?: RequestOptions) =>
      request('continueSharedConversation', { path: { token } }, options),
  }),
});
