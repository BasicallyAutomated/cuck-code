/**
 * Stub data for shared conversations (src/api/contract/sharing.ts): the variants per endpoint, and one seeded link
 * (`SHARE_DEMO_TOKEN`, on the first seeded conversation) so `/shared/<token>` shows something in dev and e2e.
 */
import type { Conversation, ConversationShare, ShareLink, SharedConversation } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import { MOCK_ME } from './people.mock.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const HOUR_MS = 60 * 60_000;

/** The seeded link's token: `/shared/share-demo` (the first seeded conversation, view and continue). */
export const SHARE_DEMO_TOKEN = 'share-demo';

/** How many of a conversation's messages a snapshot holds at most (the mock keeps it short). */
export const SHARE_SNAPSHOT_MAX = 24;

/** The name a link shows as its sharer (the signed-in user). */
export const SHARED_BY_NAME = MOCK_ME.displayName;

/** The seeded link (its conversation id is filled in from the dataset). */
export function seededShareLink(conversationId: string): ShareLink {
  const at = new Date(MOCK_EPOCH_MS - 3 * HOUR_MS).toISOString();
  return {
    conversationId,
    token: SHARE_DEMO_TOKEN,
    access: 'continue',
    visibility: 'org',
    createdAt: at,
    snapshotAt: at,
    viewCount: 4,
  };
}

/** A fresh link's token (opaque; the real server makes it unguessable). */
export const shareToken = (id: string): string => `share-${id}`;

export const sharingErrors = {
  linkNotFound: apiError('not_found', 'This link was revoked or never existed.', 'mock-req-share-not-found', false),
  viewOnly: apiError('forbidden', 'This link only allows viewing.', 'mock-req-share-view-only', false),
  conversationNotFound: apiError('not_found', 'Conversation not found.', 'mock-req-share-conversation', false),
} as const;

const unavailable = (endpoint: string) =>
  apiError('unavailable', 'Sharing is temporarily unavailable.', `mock-req-${endpoint}`, true);

const EXAMPLE_LINK = seededShareLink('conversation-example');

const EXAMPLE_SHARED: SharedConversation = {
  token: SHARE_DEMO_TOKEN,
  title: 'Shared conversation',
  sharedByName: SHARED_BY_NAME,
  snapshotAt: EXAMPLE_LINK.snapshotAt,
  access: 'continue',
  messages: [],
};

const EXAMPLE_CONVERSATION: Conversation = {
  id: 'conversation-continued',
  kind: 'assistant',
  title: 'Shared conversation',
  preview: '',
  updatedAt: EXAMPLE_LINK.snapshotAt,
  messageCount: 0,
  participants: [],
  unreadCount: 0,
  pinned: false,
  lastReadMessageId: null,
  createdAt: EXAMPLE_LINK.snapshotAt,
};

export function createSharingMocks() {
  return {
    getConversationShare: {
      populated: { link: EXAMPLE_LINK },
      empty: { link: null },
      error: unavailable('get-conversation-share'),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<ConversationShare>,
    shareConversation: {
      success: { link: EXAMPLE_LINK },
      error: unavailable('share-conversation'),
    } satisfies MockMutationVariants<ConversationShare>,
    unshareConversation: {
      success: { link: null },
      error: unavailable('unshare-conversation'),
    } satisfies MockMutationVariants<ConversationShare>,
    getSharedConversation: {
      populated: EXAMPLE_SHARED,
      empty: EXAMPLE_SHARED,
      error: unavailable('get-shared-conversation'),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<SharedConversation>,
    continueSharedConversation: {
      success: EXAMPLE_CONVERSATION,
      error: unavailable('continue-shared-conversation'),
    } satisfies MockMutationVariants<Conversation>,
  };
}
