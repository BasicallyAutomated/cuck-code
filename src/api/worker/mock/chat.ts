/** Chat's mock fragment: the conversation and message request endpoints (streams are MockBackend's core). */
import type { Conversation, chatApi } from '../../contract/index.ts';
import { ApiFailure } from '../../errors.ts';
import { toSummary } from '../../../mocks/chat.mock.ts';
import { asParticipant, MOCK_ME } from '../../../mocks/people.mock.ts';
import { logParamsOf } from '../backend.ts';
import { withConversationUsage } from './usage.ts';
import type { MockFeature } from './context.ts';

/** What the request log shows instead of search words (user text is never logged). */
const SEARCH_LOGGED = '…';

export const createChatMock: MockFeature<typeof chatApi> = (mock) => ({
  listConversations: (params, ctx) => {
    const variants = mock.data.endpoints.listConversations;
    const { q, kind, ...page } = params.query;
    // Search words are user text: the log says only that the list was filtered.
    const shown = kind === undefined ? page : { ...page, kind };
    const log = logParamsOf({ query: q === undefined ? shown : { ...shown, q: SEARCH_LOGGED } });
    // The messenger sections page on their own (`@pageN` counts the main list's pages, as before).
    const scope = kind === 'messenger' ? kind : undefined;
    return mock.query('listConversations', scope, log, ctx, variants, (mode) =>
      mode === 'empty' && !mock.chat.seededEmpty.conversations
        ? variants.empty
        : mock.page(mock.chat.summaries(q, kind), page),
    );
  },

  getConversation: (params, ctx) => {
    const { conversationId } = params.path;
    const variants = mock.data.endpoints.getConversation;
    return mock.query('getConversation', undefined, logParamsOf(params), ctx, variants, (mode) => {
      const record = mock.chat.conversations.get(conversationId);
      // `empty`: the conversation exists but has no messages yet — unless it was created this session.
      if (mode === 'empty' && !(record && mock.chat.seededEmpty.conversations)) {
        return { ...variants.empty, id: conversationId, title: record?.title ?? variants.empty.title };
      }
      if (!record) throw new ApiFailure(mock.data.errors.conversationNotFound.error);
      return withConversationUsage(record, mock.chat.conversations.thread(conversationId));
    });
  },

  listMessages: (params, ctx) => {
    const { conversationId } = params.path;
    const variants = mock.data.endpoints.listMessages;
    return mock.query('listMessages', conversationId, logParamsOf(params), ctx, variants, (mode) => {
      const thread = mock.chat.conversations.thread(conversationId);
      if (mode === 'empty' && (!mock.chat.seededEmpty.threads || !thread)) return variants.empty;
      if (!thread) throw new ApiFailure(mock.data.errors.conversationNotFound.error);
      return mock.page(thread.sequence(), params.query);
    });
  },

  createConversation: (params, ctx) => {
    const request = params.body;
    const variants = mock.data.endpoints.createConversation;
    // The title is user text: not logged.
    return mock.mutation('createConversation', null, ctx, variants, () => {
      const at = mock.iso();
      const titled = request.title !== undefined && request.title.trim().length > 0;
      const kind = request.kind ?? variants.success.kind;
      const others = (request.participantIds ?? []).flatMap((personId) => {
        const person = mock.people.get(personId);
        return person ? [asParticipant(person)] : [];
      });
      // A direct conversation is opened, not duplicated: the existing one with that person is the answer.
      if (kind === 'direct') {
        const existing = mock.messenger.directWith(others[0]?.id);
        if (existing) return existing;
      }
      const me = variants.success.participants.filter((participant) => participant.kind === 'user');
      const derived =
        kind === 'assistant' ? variants.success.title : others.map((person) => person.displayName).join(', ');
      const record: Conversation = {
        ...variants.success,
        id: mock.newId(),
        kind,
        title: titled ? (request.title ?? '').trim() : derived || variants.success.title,
        createdAt: at,
        updatedAt: at,
        ...(kind === 'assistant' ? {} : { participants: [...me, ...others], lastReadMessageId: null }),
        // Agent context (the agents API): a temporary chat, the assistant it starts with, the space it belongs to.
        ...(kind === 'assistant' && request.temporary === true ? { temporary: true } : {}),
        ...(kind === 'assistant' && request.assistantId !== undefined ? { assistantId: request.assistantId } : {}),
        ...(kind === 'assistant' && request.spaceId !== undefined ? { spaceId: request.spaceId } : {}),
      };
      if (!titled && kind === 'assistant') mock.chat.untitled.add(record.id);
      mock.chat.ensure(record);
      mock.realtime.push({ type: 'conversation.created', conversation: toSummary(record), createdBy: MOCK_ME.id });
      return record;
    });
  },
  listModels: (_params, ctx) => {
    const variants = mock.data.endpoints.listModels;
    return mock.query('listModels', undefined, null, ctx, variants, (mode) =>
      mode === 'empty' ? variants.empty : variants.populated,
    );
  },

  updateConversation: (params, ctx) => {
    const { conversationId } = params.path;
    const { title, pinned } = params.body;
    const variants = mock.data.endpoints.updateConversation;
    // The title is user text: not logged.
    return mock.mutation('updateConversation', { conversationId }, ctx, variants, () => {
      const record = mock.chat.conversations.get(conversationId);
      if (!record) throw new ApiFailure(mock.data.errors.conversationNotFound.error);
      const trimmed = title?.trim();
      if (trimmed === '') throw new ApiFailure(variants.error.error);
      if (trimmed !== undefined) mock.chat.untitled.delete(conversationId);
      const next: Conversation = {
        ...record,
        ...(trimmed === undefined ? {} : { title: trimmed }),
        ...(pinned === undefined ? {} : { pinned }),
      };
      mock.chat.conversations.put(next);
      return next;
    });
  },

  deleteConversation: (params, ctx) => {
    const { conversationId } = params.path;
    const variants = mock.data.endpoints.deleteConversation;
    return mock.mutation('deleteConversation', { conversationId }, ctx, variants, () => {
      if (!mock.chat.remove(conversationId)) throw new ApiFailure(mock.data.errors.conversationNotFound.error);
      return { id: conversationId };
    });
  },

  setMessageFeedback: (params, ctx) => {
    const { conversationId, messageId } = params.path;
    const { value } = params.body;
    const reason = value === 'down' ? (params.body.reason ?? null) : null;
    const variants = mock.data.endpoints.setMessageFeedback;
    return mock.mutation('setMessageFeedback', { conversationId, messageId, value }, ctx, variants, () => {
      const rated = mock.chat.rate(conversationId, messageId, value === null ? null : { value, reason });
      if (!rated) throw new ApiFailure(mock.data.errors.messageNotFound.error);
      return { messageId, value, reason };
    });
  },

  selectMessageVersion: (params, ctx) => {
    const { conversationId, messageId } = params.path;
    const variants = mock.data.endpoints.selectMessageVersion;
    return mock.mutation('selectMessageVersion', { conversationId, messageId }, ctx, variants, () => {
      const thread = mock.chat.conversations.thread(conversationId);
      if (!thread) throw new ApiFailure(mock.data.errors.conversationNotFound.error);
      if (mock.chat.streaming(conversationId)) throw new ApiFailure(variants.error.error);
      const messages = mock.chat.branches.select(conversationId, thread, messageId);
      if (!messages) throw new ApiFailure(mock.data.errors.messageNotFound.error);
      const last = thread.at(thread.total);
      if (last) mock.chat.touch(conversationId, last);
      return { messages, messageCount: thread.total };
    });
  },
  getMessageCalls: (params, ctx) => {
    const { conversationId, messageId } = params.path;
    const variants = mock.data.endpoints.getMessageCalls;
    return mock.query('getMessageCalls', undefined, logParamsOf(params), ctx, variants, (mode) => {
      // A conversation or message the mock does not hold is not found (an empty-scenario thread is never seeded).
      const thread = mock.chat.conversations.thread(conversationId);
      if (mode !== 'empty') {
        if (!thread) throw new ApiFailure(mock.data.errors.conversationNotFound.error);
        if (!thread.find(messageId)) throw new ApiFailure(mock.data.errors.messageNotFound.error);
      }
      return { ...(mode === 'empty' ? variants.empty : variants.populated), messageId };
    });
  },
  // A reply still marked streaming is stored as stopped; one that ended answers `stopped: false`.
  stopMessage: (params, ctx) => {
    const { conversationId, messageId } = params.path;
    const variants = mock.data.endpoints.stopMessage;
    return mock.mutation('stopMessage', { conversationId, messageId }, ctx, variants, () => {
      const thread = mock.chat.conversations.thread(conversationId);
      const message = thread?.find(messageId);
      if (!thread || message?.role !== 'assistant') throw new ApiFailure(mock.data.errors.messageNotFound.error);
      if (message.status !== 'streaming') return { messageId, stopped: false };
      thread.replace({ ...message, status: 'stopped' });
      return { messageId, stopped: true };
    });
  },
  // @gen:handlers
});
