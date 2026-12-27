/**
 * Shared conversations' mock fragment (src/api/contract/sharing.ts): one live link per conversation, held in
 * memory; a snapshot is the conversation's first messages (up to SHARE_SNAPSHOT_MAX) in the chat store, its
 * messages after `snapshotAt` left out. Creating or changing a link checks `conversations.share` (and
 * `conversations.sharePublic` for `anyone`) and records an audit event; "continue" copies the snapshot into a new
 * assistant conversation of the user's. Seeded with one link (SHARE_DEMO_TOKEN) on the first conversation.
 *
 * A chat on sessions (the Chat tab's chats are the person's projectless sessions) is shared by its session id, the
 * conversation it is, as the engine does (server/features/sessions/shares.ts): its title and snapshot are the code
 * workspace's session and transcript; its links are view only (`continue` answers `forbidden`).
 */
import type { Conversation, Id, Message, ShareLink, SharedConversation, sharingApi } from '../../contract/index.ts';
import { ApiFailure } from '../../errors.ts';
import {
  SHARE_SNAPSHOT_MAX,
  SHARED_BY_NAME,
  seededShareLink,
  shareToken,
  sharingErrors,
  createSharingMocks,
} from '../../../mocks/sharing.mock.ts';
import { MOCK_ME } from '../../../mocks/people.mock.ts';
import type { MockContext, MockFeature, MockFragment } from './context.ts';

/** The chat on sessions `id` names (the code workspace's session), or null when it is none. */
function sessionChat(
  mock: MockContext,
  id: Id,
): { readonly title: string; readonly messages: () => readonly Message[] } | null {
  const code = mock.code;
  if (code === null) return null;
  try {
    const session = code.session(id);
    return { title: session.title, messages: () => code.messages(id) };
  } catch {
    return null;
  }
}

function snapshot(mock: MockContext, link: ShareLink): readonly Message[] {
  const thread = mock.chat.conversations.thread(link.conversationId);
  if (!thread)
    return (sessionChat(mock, link.conversationId)?.messages() ?? [])
      .filter((message) => message.createdAt <= link.snapshotAt)
      .slice(-SHARE_SNAPSHOT_MAX);
  const messages: Message[] = [];
  const last = Math.min(thread.total, SHARE_SNAPSHOT_MAX);
  for (let position = 1; position <= last; position++) {
    const message = thread.at(position);
    if (message && message.createdAt <= link.snapshotAt) messages.push(message);
  }
  return messages;
}

export const createSharingMock: MockFeature<typeof sharingApi> = (mock) => {
  const variants = mock.data.endpoints;
  const links = new Map<Id, ShareLink>();
  const first = mock.data.conversations[0];
  if (first && !mock.scenario.seedsEmpty('getConversationShare')) {
    links.set(first.id, seededShareLink(first.id));
  }
  const byToken = (token: string): ShareLink => {
    const link = [...links.values()].find((candidate) => candidate.token === token);
    if (!link) throw new ApiFailure(sharingErrors.linkNotFound.error);
    return link;
  };
  const titleOf = (conversationId: Id): string => {
    const title = mock.chat.conversations.get(conversationId)?.title ?? sessionChat(mock, conversationId)?.title;
    if (title === undefined) throw new ApiFailure(sharingErrors.conversationNotFound.error);
    return title;
  };

  return {
    getConversationShare: ({ path }, ctx) =>
      mock.query(
        'getConversationShare',
        undefined,
        { conversationId: path.conversationId },
        ctx,
        variants.getConversationShare,
        (mode) => {
          // An unknown conversation is `not_found`, like every other read of one.
          titleOf(path.conversationId);
          return mode === 'empty' ? { link: null } : { link: links.get(path.conversationId) ?? null };
        },
      ),
    shareConversation: ({ path, body }, ctx) =>
      mock.mutation(
        'shareConversation',
        { conversationId: path.conversationId },
        ctx,
        variants.shareConversation,
        () => {
          const title = titleOf(path.conversationId);
          const now = mock.iso();
          const previous = links.get(path.conversationId);
          const link: ShareLink = {
            conversationId: path.conversationId,
            token: previous?.token ?? shareToken(mock.newId()),
            access: body.access,
            visibility: body.visibility,
            createdAt: previous?.createdAt ?? now,
            snapshotAt: now,
            viewCount: previous?.viewCount ?? 0,
          };
          links.set(path.conversationId, link);
          mock.workspace.record('conversation.shared', 'conversation', path.conversationId, title);
          mock.realtime.push({
            type: 'conversation.shared',
            conversationId: path.conversationId,
            title,
            sharedBy: MOCK_ME.id,
            audience: 'link',
          });
          return { link };
        },
      ),
    unshareConversation: ({ path }, ctx) =>
      mock.mutation(
        'unshareConversation',
        { conversationId: path.conversationId },
        ctx,
        variants.unshareConversation,
        () => {
          if (links.delete(path.conversationId)) {
            mock.workspace.record(
              'conversation.unshared',
              'conversation',
              path.conversationId,
              titleOf(path.conversationId),
            );
          }
          return { link: null };
        },
      ),
    getSharedConversation: ({ path }, ctx) =>
      mock.query('getSharedConversation', undefined, null, ctx, variants.getSharedConversation, (mode) => {
        const link = byToken(path.token);
        const shared: SharedConversation = {
          token: link.token,
          title: titleOf(link.conversationId),
          sharedByName: SHARED_BY_NAME,
          snapshotAt: link.snapshotAt,
          access: link.access,
          messages: mode === 'empty' ? [] : snapshot(mock, link),
        };
        links.set(link.conversationId, { ...link, viewCount: link.viewCount + 1 });
        return shared;
      }),
    continueSharedConversation: ({ path }, ctx) =>
      mock.mutation('continueSharedConversation', null, ctx, variants.continueSharedConversation, () => {
        const link = byToken(path.token);
        if (link.access !== 'continue') throw new ApiFailure(sharingErrors.viewOnly.error);
        const source = mock.chat.conversations.get(link.conversationId);
        if (!source && sessionChat(mock, link.conversationId) !== null)
          throw new ApiFailure(sharingErrors.viewOnly.error);
        if (!source) throw new ApiFailure(sharingErrors.conversationNotFound.error);
        const now = mock.iso();
        const id = mock.newId();
        const record: Conversation = {
          ...source,
          id,
          kind: 'assistant',
          messageCount: 0,
          unreadCount: 0,
          pinned: false,
          lastReadMessageId: null,
          createdAt: now,
          updatedAt: now,
        };
        mock.chat.ensure(record);
        const thread = mock.chat.conversations.thread(id);
        let parentId: Id | undefined;
        for (const message of snapshot(mock, link)) {
          if (!thread) break;
          const copy: Message = {
            ...message,
            id: mock.newId(),
            conversationId: id,
            position: thread.total + 1,
            ...(parentId === undefined ? {} : { parentId }),
          };
          const { versions: _versions, ...single } = copy;
          thread.append(single);
          mock.chat.touch(id, single);
          parentId = single.id;
        }
        return mock.chat.conversations.get(id) ?? record;
      }),
  };
};

/** Sharing's fragment for the mock backend's table (./fragments.ts): loaded on the first sharing request. */
export const sharingMockFragment: MockFragment<typeof sharingApi> = {
  data: createSharingMocks,
  handlers: createSharingMock,
};
