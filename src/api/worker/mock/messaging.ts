/**
 * Messenger mode's mock fragment (contract: src/api/contract/messaging.ts). Conversations and timelines are the
 * chat store's; reactions, thread replies and markers are the messenger state's (./messenger-state.ts). Each change
 * is pushed over realtime the way a server tells everyone else (the user's own client included, which applies it
 * idempotently), and a post sets the simulated people going (./messenger-sim.ts). Message text is never logged.
 */
import type {
  Conversation,
  Id,
  Message,
  MessagePart,
  Participant,
  Person,
  messagingApi,
} from '../../contract/index.ts';
import { ApiFailure } from '../../errors.ts';
import { toSummary } from '../../../mocks/chat.mock.ts';
import { VOICE_CLIP_TYPE, voiceClip } from '../../../mocks/messaging.mock.ts';
import { arraySequence } from '../../../mocks/paginate.ts';
import { MOCK_ME } from '../../../mocks/people.mock.ts';
import { logParamsOf } from '../backend.ts';
import type { MockFeature } from './context.ts';
import { MessengerSim } from './messenger-sim.ts';

const byPosition = (message: Message): readonly number[] => [message.position];
const byName = (person: Participant): readonly string[] => [person.displayName.toLocaleLowerCase(), person.id];
const SECOND = 1000;
/** What the request log shows instead of search words (user text is never logged). */
const SEARCH_LOGGED = '…';

/** Contacts are served in the reverse of A → Z: each one's key is its place in that order. */
const byContactKey =
  (ascending: readonly Person[]) =>
  (person: Person): readonly number[] => [ascending.indexOf(person)];

/** `message` with `deletedAt`, and nothing left of what it said. */
function tombstone(message: Message, deletedAt: string): Message {
  const { parts: _parts, reactions: _reactions, replyToId: _replyToId, editedAt: _editedAt, ...kept } = message;
  return { ...kept, content: '', deletedAt };
}

/** The text parts replaced by `content` (files stay). */
function withText(message: Message, content: string): Message {
  const files = (message.parts ?? []).filter((part) => part.type !== 'text');
  const { parts: _parts, ...rest } = message;
  return files.length === 0
    ? { ...rest, content }
    : { ...rest, content, parts: [{ type: 'text', text: content }, ...files] };
}

export const createMessagingMock: MockFeature<typeof messagingApi> = (mock) => {
  const { endpoints, errors, messaging } = mock.data;
  const sim = new MessengerSim(mock);
  /** Voice messages in the seeded timelines and threads: attachment id → length. */
  const seededDurations = new Map<Id, number>();
  for (const messages of [...Object.values(messaging.threads), ...Object.values(messaging.replies)]) {
    for (const message of messages) {
      for (const part of message.parts ?? []) {
        if (part.type === 'attachment' && part.attachment.durationMs !== undefined) {
          seededDurations.set(part.attachment.id, part.attachment.durationMs);
        }
      }
    }
  }

  /** A direct, group or channel conversation (assistant conversations stream instead). */
  const messengerConversation = (conversationId: Id): Conversation => {
    const record = mock.chat.conversations.get(conversationId);
    if (!record) throw new ApiFailure(errors.conversationNotFound.error);
    if (record.kind === 'assistant') throw new ApiFailure(messaging.errors.notMessenger.error);
    return record;
  };

  const ownMessage = (conversationId: Id, messageId: Id): Message => {
    const message = mock.messenger.find(conversationId, messageId);
    if (!message || message.deletedAt !== undefined) throw new ApiFailure(errors.messageNotFound.error);
    if (message.author?.id !== MOCK_ME.id) throw new ApiFailure(messaging.errors.notYours.error);
    return message;
  };

  /** The user's read state: everything up to `position` read; the unread count is what others wrote after it. */
  const readUpTo = (record: Conversation, message: Message): Conversation => {
    const timeline = mock.chat.conversations.thread(record.id);
    if (!timeline) return record;
    let unreadCount = 0;
    for (let position = message.position + 1; position <= timeline.total; position += 1) {
      if (timeline.at(position)?.author?.id !== MOCK_ME.id) unreadCount += 1;
    }
    return { ...record, lastReadMessageId: message.id, unreadCount };
  };

  const announceRecord = (conversationId: Id): void => {
    const record = mock.chat.conversations.get(conversationId);
    if (record) mock.realtime.push({ type: 'conversation.updated', conversation: toSummary(record) });
  };

  return {
    listParticipants: (params, ctx) => {
      const variants = endpoints.listParticipants;
      return mock.query('listParticipants', undefined, logParamsOf(params), ctx, variants, (mode) => {
        if (mode === 'empty') return variants.empty;
        const record = mock.chat.conversations.get(params.path.conversationId);
        if (!record) throw new ApiFailure(errors.conversationNotFound.error);
        const sorted = [...record.participants].sort((a, b) =>
          a.displayName.localeCompare(b.displayName, undefined, { sensitivity: 'base' }),
        );
        return mock.page(arraySequence(sorted, byName), params.query);
      });
    },

    postMessage: (params, ctx) => {
      const { conversationId } = params.path;
      const request = params.body;
      const variants = endpoints.postMessage;
      // Ids only: the text is the user's.
      const log = { conversationId, clientMessageId: request.clientMessageId };
      return mock.mutation('postMessage', log, ctx, variants, () => {
        const record = messengerConversation(conversationId);
        const again = mock.messenger.posted(request.clientMessageId);
        if (again) return again;
        const files = (request.attachmentIds ?? []).map((attachmentId) => {
          const attachment = mock.attachments.get(attachmentId);
          if (!attachment) throw new ApiFailure(errors.attachmentNotFound.error);
          return attachment;
        });
        if (request.content.trim() === '' && files.length === 0) throw new ApiFailure(errors.emptyContent.error);
        const parts: MessagePart[] | undefined =
          files.length === 0
            ? undefined
            : [
                ...(request.content === '' ? [] : [{ type: 'text', text: request.content } as const]),
                ...files.map((attachment): MessagePart => ({ type: 'attachment', attachment })),
              ];
        const base = {
          id: mock.newId(),
          clientMessageId: request.clientMessageId,
          conversationId,
          role: 'user',
          author: { kind: 'user', id: MOCK_ME.id },
          // The echo of what the user sent (never placeholder-resolved).
          content: request.content,
          status: 'complete',
          createdAt: mock.iso(),
          ...(parts === undefined ? {} : { parts }),
          ...(request.replyToId === undefined ? {} : { replyToId: request.replyToId }),
        } as const;

        let stored: Message;
        if (request.threadId !== undefined) {
          const rootId = request.threadId;
          const root = mock.chat.conversations.thread(conversationId)?.find(rootId);
          if (!root) throw new ApiFailure(errors.messageNotFound.error);
          stored = { ...base, threadId: rootId, position: mock.messenger.replies(rootId).length + 1 };
          mock.messenger.addReply({ ...stored, threadId: rootId });
          const grown: Message = {
            ...root,
            thread: { replyCount: mock.messenger.replies(rootId).length, lastReplyAt: stored.createdAt },
          };
          mock.messenger.replace(grown);
          mock.realtime.push({ type: 'message.updated', message: grown });
        } else {
          const timeline = mock.chat.conversations.thread(conversationId);
          if (!timeline) throw new ApiFailure(errors.conversationNotFound.error);
          const previous = timeline.at(timeline.total);
          stored = { ...base, position: timeline.total + 1, ...(previous ? { parentId: previous.id } : {}) };
          timeline.append(stored);
          mock.chat.touch(conversationId, stored);
          // Writing is reading: the user has seen everything up to their own message.
          const touched = mock.chat.conversations.get(conversationId);
          if (touched) mock.chat.conversations.put(readUpTo(touched, stored));
          announceRecord(conversationId);
        }
        mock.messenger.rememberPost(request.clientMessageId, stored);
        sim.afterPost(record, stored);
        return stored;
      });
    },

    updateMessage: (params, ctx) => {
      const { conversationId, messageId } = params.path;
      const variants = endpoints.updateMessage;
      return mock.mutation('updateMessage', { conversationId, messageId }, ctx, variants, () => {
        messengerConversation(conversationId);
        const message = ownMessage(conversationId, messageId);
        const content = params.body.content;
        if (content.trim() === '') throw new ApiFailure(errors.emptyContent.error);
        const edited: Message = { ...withText(message, content), editedAt: mock.iso() };
        mock.messenger.replace(edited);
        if (edited.threadId === undefined) {
          const timeline = mock.chat.conversations.thread(conversationId);
          if (timeline?.total === edited.position) mock.chat.touch(conversationId, edited);
        }
        mock.realtime.push({ type: 'message.updated', message: edited });
        return edited;
      });
    },

    deleteMessage: (params, ctx) => {
      const { conversationId, messageId } = params.path;
      const variants = endpoints.deleteMessage;
      return mock.mutation('deleteMessage', { conversationId, messageId }, ctx, variants, () => {
        messengerConversation(conversationId);
        const message = ownMessage(conversationId, messageId);
        const deletedAt = mock.iso();
        mock.messenger.replace(tombstone(message, deletedAt));
        mock.realtime.push({ type: 'message.deleted', conversationId, messageId });
        return { conversationId, messageId, deletedAt };
      });
    },

    setReaction: (params, ctx) => {
      const { conversationId, messageId } = params.path;
      const { emoji, reacted } = params.body;
      const variants = endpoints.setReaction;
      return mock.mutation('setReaction', { conversationId, messageId, reacted }, ctx, variants, () => {
        messengerConversation(conversationId);
        const message = mock.messenger.find(conversationId, messageId);
        if (!message || message.deletedAt !== undefined) throw new ApiFailure(errors.messageNotFound.error);
        if (emoji.trim() === '') throw new ApiFailure(variants.error.error);
        const reactions = mock.messenger.react(messageId, emoji, MOCK_ME.id, reacted);
        const { reactions: _previous, ...rest } = message;
        mock.messenger.replace(reactions.length === 0 ? rest : { ...rest, reactions });
        mock.realtime.push({ type: 'reaction', conversationId, messageId, reactions });
        return { messageId, reactions };
      });
    },

    listThreadReplies: (params, ctx) => {
      const { conversationId, messageId } = params.path;
      const variants = endpoints.listThreadReplies;
      return mock.query('listThreadReplies', messageId, logParamsOf(params), ctx, variants, (mode) => {
        if (mode === 'empty') return variants.empty;
        const root = mock.chat.conversations.thread(conversationId)?.find(messageId);
        if (!root) throw new ApiFailure(errors.messageNotFound.error);
        return mock.page(arraySequence(mock.messenger.replies(messageId), byPosition), params.query);
      });
    },

    markConversationRead: (params, ctx) => {
      const { conversationId } = params.path;
      const { messageId } = params.body;
      const variants = endpoints.markConversationRead;
      return mock.mutation('markConversationRead', { conversationId, messageId }, ctx, variants, () => {
        const record = mock.chat.conversations.get(conversationId);
        const timeline = mock.chat.conversations.thread(conversationId);
        if (!record || !timeline) throw new ApiFailure(errors.conversationNotFound.error);
        const message = timeline.find(messageId);
        if (!message) throw new ApiFailure(errors.messageNotFound.error);
        const current =
          record.lastReadMessageId === null ? 0 : (timeline.find(record.lastReadMessageId)?.position ?? 0);
        // Markers never move back.
        const next = message.position > current ? readUpTo(record, message) : record;
        if (next !== record) {
          mock.chat.conversations.put(next);
          announceRecord(conversationId);
        }
        return { conversationId, lastReadMessageId: next.lastReadMessageId, unreadCount: next.unreadCount };
      });
    },

    listReadMarkers: (params, ctx) => {
      const { conversationId } = params.path;
      const variants = endpoints.listReadMarkers;
      return mock.query('listReadMarkers', undefined, logParamsOf(params), ctx, variants, (mode) => {
        if (!mock.chat.conversations.get(conversationId)) throw new ApiFailure(errors.conversationNotFound.error);
        return { conversationId, markers: mode === 'empty' ? [] : mock.messenger.markers(conversationId) };
      });
    },

    fetchAudio: async (params, ctx) => {
      const { attachmentId } = params.path;
      const variants = endpoints.fetchAudio;
      let recorded: Blob | undefined;
      const clip = await mock.query('fetchAudio', undefined, logParamsOf(params), ctx, variants, (mode) => {
        if (mode === 'empty') return variants.empty;
        // Uploaded this session and still kept: its own bytes, as a real server would serve them.
        recorded = mock.uploadedAudio.get(attachmentId);
        if (recorded !== undefined) return variants.populated;
        // Uploaded this session (no length known: the default), or a seeded voice message (its own length).
        const uploaded = mock.attachments.get(attachmentId);
        const durationMs = uploaded?.durationMs ?? seededDurations.get(attachmentId);
        if (uploaded === undefined && durationMs === undefined) throw new ApiFailure(variants.error.error);
        return { seconds: durationMs === undefined ? variants.populated.seconds : durationMs / SECOND };
      });
      return recorded ?? new Blob([voiceClip(clip.seconds)], { type: VOICE_CLIP_TYPE });
    },
    listContacts: (params, ctx) => {
      const variants = endpoints.listContacts;
      const { q, ...page } = params.query;
      // The search words are user text: the log says only that the list was filtered.
      const log = { query: q === undefined ? page : { ...page, q: SEARCH_LOGGED } };
      return mock.query('listContacts', undefined, log, ctx, variants, (mode) => {
        if (mode === 'empty') return variants.empty;
        const needle = (q ?? '').trim().toLocaleLowerCase();
        const matching = mock.people
          .all()
          .filter((person) => person.id !== MOCK_ME.id && person.displayName.toLocaleLowerCase().includes(needle))
          .toReversed();
        return mock.page(arraySequence(matching, byContactKey(matching)), page);
      });
    },
    // @gen:handlers
  };
};
