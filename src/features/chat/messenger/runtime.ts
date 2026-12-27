/**
 * The messenger runtime (capability `messaging`): everything messenger mode keeps outside React, created with the
 * chat runtime (once per app services) so it outlives route changes. It owns:
 *  - the live subscription (`acquire`, ref-counted: open while a chat view is mounted) and how each realtime event
 *    lands — in the TanStack cache (list sections, records, threads) and in the conversation's TimelineIndex;
 *  - the stores (connection, typing, receipts, presence) and the outbox;
 *  - the user's own changes: reactions, edits, deletes, read markers.
 *
 * Timeline guarantees (docs/architecture/chat-composer-and-modes.md › Messenger mode): a message that arrives is
 * parsed BEFORE it is appended (it mounts at its final height, never `pending`) and becomes one new slot; an edit, a
 * reaction or a delete changes that slot's message only (`TimelineIndex.update`: one row re-renders, membership is
 * untouched). Events for a timeline that is still loading wait for it; for one never opened they are left to its
 * history fetch. After a reconnect (or `realtime.resync`) the open timelines catch up from their newest page, lists
 * and records are refetched, and the outbox resumes.
 */
import type { QueryClient } from '@tanstack/react-query';
import type { ApiClient } from '../../../api/index.ts';
import type {
  ApiEvent,
  Conversation,
  ConversationSummary,
  CursorPage,
  Id,
  Message,
  ReadState,
} from '../../../api/contract/index.ts';
import type { MarkdownClient } from '../../../app/markdown/index.ts';
import { localPersonId } from '../../../app/shell/account/local-person.ts';
import { catchUpConversation, renderAhead } from '../state/catch-up.ts';
import type { ConversationTimeline } from '../state/conversation-timeline.ts';
import { chatKeys } from '../state/queries.ts';
import type { RowKey, TimelineIndex } from '../state/timeline-index.ts';
import { Outbox, type OutboxPost, type OutboxTarget } from './outbox.ts';
import { messengerKeys } from './queries.ts';
import {
  mergeRecord,
  patchSummary,
  tombstoneOf,
  toggleReaction,
  upsertSummary,
  withReactions,
  type ConversationPages,
} from './reducers.ts';
import { ConnectionStore, PresenceStore, ReceiptStore, TypingStore } from './stores.ts';

/** A message's text gets this long to parse before it shows as plain text (as for the user's own sends). */
export const ARRIVAL_PARSE_DEADLINE_MS = 400;
/** How many of the newest messages a catch-up reads (after a reconnect or a resync). */
export { CATCH_UP_LIMIT } from '../state/catch-up.ts';

export interface MessengerRuntimeDeps {
  readonly api: ApiClient;
  readonly markdown: MarkdownClient;
  readonly queryClient: QueryClient;
  /** The conversation's timeline if it exists (never creates one). */
  readonly existing: (conversationId: Id) => ConversationTimeline | undefined;
  /** The conversation's timeline (created on first use). */
  readonly timeline: (conversationId: Id) => ConversationTimeline;
}

export class MessengerRuntime {
  readonly connection = new ConnectionStore();
  readonly typing = new TypingStore();
  readonly receipts = new ReceiptStore();
  readonly presence = new PresenceStore();
  readonly outbox: Outbox;
  readonly #deps: MessengerRuntimeDeps;
  #me: Id | null = null;
  #holders = 0;
  #off: (() => void) | null = null;
  /** Voice messages playable without a download: attachment id → blob: URL (the user's own recordings, fetched clips). */
  readonly #audio = new Map<Id, string>();
  readonly #audioLoads = new Map<Id, Promise<string>>();
  /** Per conversation, the arrivals still being parsed (in order). */
  readonly #arrivals = new Map<Id, Promise<void>>();
  /** The newest message each conversation was marked read up to (by this client). */
  readonly #marked = new Map<Id, Id>();

  constructor(deps: MessengerRuntimeDeps) {
    this.#deps = deps;
    this.outbox = new Outbox({
      api: deps.api,
      me: () => this.#me,
      online: () => this.connection.online,
      onRecording: (attachmentId, recording) => {
        this.registerLocalAudio(attachmentId, recording);
      },
      onUploaded: (attachment, recording) => {
        this.#audio.set(attachment.id, URL.createObjectURL(recording));
      },
    });
  }

  /** The signed-in user's person id, once the profile is known (null before). */
  get me(): Id | null {
    return this.#me;
  }

  // ── the live subscription ───────────────────────────────────────────────────────────────────────

  /** Subscribes while anyone holds it (the chat page); returns the release. */
  acquire(): () => void {
    this.#holders += 1;
    if (this.#holders === 1) this.#start();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.#holders -= 1;
      if (this.#holders === 0) this.#stop();
    };
  }

  #start(): void {
    const { api, queryClient } = this.#deps;
    void localPersonId(api, queryClient).then((id) => {
      if (id !== null) this.#me = id;
    });
    const offEvents = api.subscribe((event) => {
      this.apply(event);
    });
    const onOnline = (): void => {
      this.outbox.resume();
    };
    window.addEventListener('online', onOnline);
    this.#off = () => {
      offEvents();
      window.removeEventListener('online', onOnline);
    };
  }

  #stop(): void {
    this.#off?.();
    this.#off = null;
  }

  /** Applies one pushed event (public for tests: the reducers' integration). */
  apply(event: ApiEvent): void {
    switch (event.type) {
      case 'realtime.status': {
        const was = this.connection.status;
        this.connection.set(event.status);
        if (event.status === 'open' && was === 'reconnecting') {
          this.resync();
          this.outbox.resume();
        }
        return;
      }
      case 'realtime.resync':
        this.resync();
        this.outbox.resume();
        return;
      case 'message.created':
        this.#arrived(event.message);
        return;
      case 'message.updated':
        this.#changed(event.message);
        return;
      case 'message.deleted':
        this.#withMessage(event.conversationId, event.messageId, (message) =>
          tombstoneOf(message, new Date().toISOString()),
        );
        return;
      case 'reaction':
        this.#withMessage(event.conversationId, event.messageId, (message) => withReactions(message, event.reactions));
        return;
      case 'read':
      case 'delivered':
        if (event.personId !== this.#me)
          this.receipts.move(event.conversationId, event.personId, event.type, event.messageId);
        return;
      case 'typing':
        if (event.personId !== this.#me) this.typing.set(event.conversationId, event.personId, event.typing);
        return;
      case 'presence':
        this.presence.set(event.personId, event.presence);
        return;
      case 'conversation.updated':
        this.#summary(event.conversation);
        return;
      case 'notification.created':
      case 'session.changed':
        return;
    }
  }

  // ── what arrives ────────────────────────────────────────────────────────────────────────────────

  #arrived(message: Message): void {
    const author = message.author?.id;
    if (author !== undefined) this.typing.stopped(message.conversationId, author);
    if (message.threadId !== undefined) {
      this.#threadUpsert(message.conversationId, message.threadId, message);
      return;
    }
    const timeline = this.#deps.existing(message.conversationId);
    if (!timeline) return;
    this.#inOrder(message.conversationId, async () => {
      await this.#whenReady(timeline);
      const { index } = timeline;
      if (index.slotOf(message.id) !== undefined) {
        index.update(message);
        return;
      }
      await this.#parse(message);
      index.append(message);
    });
  }

  /** Runs arrivals of one conversation one after another (each parses first; they still land in order). */
  #inOrder(conversationId: Id, task: () => Promise<void>): void {
    const previous = this.#arrivals.get(conversationId) ?? Promise.resolve();
    const next = previous.then(task).catch(() => undefined);
    this.#arrivals.set(conversationId, next);
  }

  #changed(message: Message): void {
    if (message.threadId !== undefined) {
      this.#threadUpsert(message.conversationId, message.threadId, message);
      return;
    }
    const timeline = this.#deps.existing(message.conversationId);
    const slot = timeline?.index.slotOf(message.id);
    if (!timeline || slot === undefined) return;
    const before = timeline.index.get(slot)?.message;
    if (before?.content === message.content) {
      timeline.index.update(message, slot);
      return;
    }
    // New text: its render first, so the row changes once, to its final height.
    void this.#parse(message).then(() => {
      timeline.index.update(message, slot);
    });
  }

  /** Changes a message wherever this client holds it (its timeline slot, or a cached thread). */
  #withMessage(conversationId: Id, messageId: Id, change: (message: Message) => Message): void {
    const index = this.#deps.existing(conversationId)?.index;
    const slot = index?.slotOf(messageId);
    const row = slot === undefined ? undefined : index?.get(slot);
    if (index && row) index.update(change(row.message), row.key);
    for (const query of this.#deps.queryClient
      .getQueryCache()
      .findAll({ queryKey: ['chat', 'thread', conversationId] })) {
      const data = query.state.data as CursorPage<Message> | undefined;
      if (!data?.data.some((reply) => reply.id === messageId)) continue;
      this.#deps.queryClient.setQueryData<CursorPage<Message>>(query.queryKey, {
        ...data,
        data: data.data.map((reply) => (reply.id === messageId ? change(reply) : reply)),
      });
    }
  }

  /** A reply joins (or changes in) its thread's cached replies, if that thread was loaded. */
  #threadUpsert(conversationId: Id, rootId: Id, message: Message): void {
    const key = messengerKeys.thread(conversationId, rootId);
    this.#deps.queryClient.setQueryData<CursorPage<Message>>(key, (data) => {
      if (data === undefined) return data;
      const at = data.data.findIndex(
        (reply) =>
          reply.id === message.id ||
          (message.clientMessageId !== undefined && reply.clientMessageId === message.clientMessageId),
      );
      if (at < 0) return { ...data, data: [...data.data, message] };
      return { ...data, data: data.data.map((reply, index) => (index === at ? message : reply)) };
    });
  }

  #summary(summary: ConversationSummary): void {
    if (summary.kind === 'assistant') return;
    const { queryClient } = this.#deps;
    queryClient.setQueryData<ConversationPages>(messengerKeys.conversations(), (data) =>
      upsertSummary(data, summary, { insertIfMissing: true }),
    );
    queryClient.setQueryData<Conversation>(chatKeys.conversation(summary.id), (record) => mergeRecord(record, summary));
    this.#deps.existing(summary.id)?.index.setServerCount(summary.messageCount);
  }

  // ── catching up ─────────────────────────────────────────────────────────────────────────────────

  /** Events may have been missed: refetch the lists and records, and catch the open timelines up. */
  resync(): void {
    const { queryClient } = this.#deps;
    void queryClient.invalidateQueries({ queryKey: messengerKeys.conversations() });
    void queryClient.invalidateQueries({ queryKey: chatKeys.conversations() });
    void queryClient.invalidateQueries({ queryKey: ['chat', 'thread'] });
    for (const query of queryClient.getQueryCache().findAll({ queryKey: ['chat', 'conversation'] })) {
      const record = query.state.data as Conversation | undefined;
      if (record === undefined || record.kind === 'assistant') continue;
      void queryClient.invalidateQueries({ queryKey: query.queryKey, exact: true });
      void this.catchUp(record.id);
      void this.loadReceipts(record.id);
    }
  }

  /** Reads the conversation's newest messages: new ones are appended (parsed first), known ones updated. */
  catchUp(conversationId: Id): Promise<void> {
    return catchUpConversation(this.#deps, this.#deps.existing(conversationId), conversationId, (index, message) =>
      this.#pendingEcho(index, message),
    );
  }

  /** The server's copy of a post still in the outbox (its echo will update the slot). */
  #pendingEcho(index: TimelineIndex, message: Message): boolean {
    return message.clientMessageId !== undefined && index.slotOf(message.clientMessageId) !== undefined;
  }

  /** Other people's markers (receipts) for a conversation. */
  async loadReceipts(conversationId: Id): Promise<void> {
    try {
      const result = await this.#deps.api.listReadMarkers(conversationId);
      this.receipts.seed(conversationId, result.markers);
    } catch {
      // Receipts are a nicety: without them the user's messages say "Sent".
    }
  }

  // ── the user's own changes ──────────────────────────────────────────────────────────────────────

  /** Posts to the conversation's timeline (through the outbox). Returns the row key, or null when refused. */
  post(conversationId: Id, post: OutboxPost): RowKey | null {
    const timeline = this.#deps.timeline(conversationId);
    const { index } = timeline;
    const target: OutboxTarget = {
      insert: async (message) => {
        await this.#parse(message);
        index.append(message);
      },
      update: (message) => {
        index.update(message);
      },
      setUnsent: (key, unsent) => {
        index.setUnsent([key], unsent);
      },
    };
    return this.outbox.post(conversationId, post, target, index.lastPosition + 1);
  }

  /** Posts a reply in a thread (its replies' cache holds the optimistic one). */
  postInThread(conversationId: Id, rootId: Id, post: Omit<OutboxPost, 'threadId'>): string | null {
    const key = messengerKeys.thread(conversationId, rootId);
    const { queryClient } = this.#deps;
    const replies = queryClient.getQueryData<CursorPage<Message>>(key)?.data ?? [];
    const target: OutboxTarget = {
      insert: (message) => {
        this.#threadUpsert(conversationId, rootId, message);
        return Promise.resolve();
      },
      update: (message) => {
        this.#threadUpsert(conversationId, rootId, message);
      },
    };
    return this.outbox.post(conversationId, { ...post, threadId: rootId }, target, replies.length + 1);
  }

  /** Adds or removes the user's reaction: shown at once, put back if the server refuses. */
  async react(conversationId: Id, messageId: Id, emoji: string, reacted: boolean): Promise<void> {
    const index = this.#deps.existing(conversationId)?.index;
    const slot = index?.slotOf(messageId);
    const before = slot === undefined ? undefined : index?.get(slot)?.message;
    const thread = before === undefined ? this.#findInThreads(conversationId, messageId) : undefined;
    const original = before ?? thread;
    if (!original) return;
    this.#withMessage(conversationId, messageId, (message) =>
      withReactions(message, toggleReaction(message.reactions, emoji, reacted)),
    );
    try {
      const result = await this.#deps.api.setReaction(conversationId, messageId, { emoji, reacted });
      this.#withMessage(conversationId, messageId, (message) => withReactions(message, result.reactions));
    } catch (error) {
      this.#withMessage(conversationId, messageId, (message) => withReactions(message, original.reactions ?? []));
      throw error;
    }
  }

  /** New text for the user's own message (optimistic; put back if refused). */
  async edit(conversationId: Id, messageId: Id, content: string): Promise<void> {
    const index = this.#deps.existing(conversationId)?.index;
    const slot = index?.slotOf(messageId);
    const before = slot === undefined ? undefined : index?.get(slot)?.message;
    if (!index || slot === undefined || !before) return;
    const optimistic: Message = { ...before, content, editedAt: new Date().toISOString() };
    await this.#parse(optimistic);
    index.update(optimistic, slot);
    try {
      const stored = await this.#deps.api.updateMessage(conversationId, before.id, { content });
      index.update(stored, slot);
    } catch (error) {
      await this.#parse(before);
      index.update(before, slot);
      throw error;
    }
  }

  /** Deletes the user's own message (it stays as a "deleted" line). */
  async remove(conversationId: Id, messageId: Id): Promise<void> {
    const result = await this.#deps.api.deleteMessage(conversationId, messageId);
    this.#withMessage(conversationId, messageId, (message) => tombstoneOf(message, result.deletedAt));
  }

  /**
   * The user has seen the conversation up to `messageId` (a message the server has): its unread count clears at once
   * and the server is told (once per message; markers never move back).
   */
  async markRead(conversationId: Id, messageId: Id): Promise<void> {
    if (this.#marked.get(conversationId) === messageId) return;
    this.#marked.set(conversationId, messageId);
    const { queryClient, api } = this.#deps;
    const apply = (state: Pick<ReadState, 'lastReadMessageId' | 'unreadCount'>): void => {
      queryClient.setQueryData<ConversationPages>(messengerKeys.conversations(), (data) =>
        patchSummary(data, conversationId, (summary) => ({ ...summary, ...state })),
      );
      queryClient.setQueryData<Conversation>(chatKeys.conversation(conversationId), (record) =>
        record === undefined ? record : { ...record, ...state },
      );
    };
    apply({ lastReadMessageId: messageId, unreadCount: 0 });
    try {
      const state = await api.markConversationRead(conversationId, { messageId });
      apply(state);
    } catch {
      // Marked again next time something is read: a lost marker only leaves a count up.
      this.#marked.delete(conversationId);
    }
  }

  // ── voice messages ──────────────────────────────────────────────────────────────────────────────

  /** A voice message's audio as a blob: URL (downloaded once per session). */
  audioUrl(attachmentId: Id): Promise<string> {
    const known = this.#audio.get(attachmentId);
    if (known !== undefined) return Promise.resolve(known);
    let load = this.#audioLoads.get(attachmentId);
    if (!load) {
      load = this.#deps.api.fetchAudio(attachmentId).then((blob) => {
        const url = URL.createObjectURL(blob);
        this.#audio.set(attachmentId, url);
        return url;
      });
      load.catch(() => {
        this.#audioLoads.delete(attachmentId);
      });
      this.#audioLoads.set(attachmentId, load);
    }
    return load;
  }

  /** A recording made here, before its upload finished (`local-…` ids): played from its own blob. */
  registerLocalAudio(attachmentId: Id, blob: Blob): void {
    if (!this.#audio.has(attachmentId)) this.#audio.set(attachmentId, URL.createObjectURL(blob));
  }

  dispose(): void {
    this.#stop();
    this.typing.dispose();
    for (const url of this.#audio.values()) URL.revokeObjectURL(url);
    this.#audio.clear();
  }

  // ── plumbing ────────────────────────────────────────────────────────────────────────────────────

  #findInThreads(conversationId: Id, messageId: Id): Message | undefined {
    for (const query of this.#deps.queryClient
      .getQueryCache()
      .findAll({ queryKey: ['chat', 'thread', conversationId] })) {
      const found = (query.state.data as CursorPage<Message> | undefined)?.data.find((reply) => reply.id === messageId);
      if (found) return found;
    }
    return undefined;
  }

  #parse(message: Message): Promise<void> {
    return this.#parseAll([message]);
  }

  #parseAll(messages: readonly Message[]): Promise<void> {
    return renderAhead(this.#deps.markdown, messages, ARRIVAL_PARSE_DEADLINE_MS);
  }

  /** Resolves once the timeline has its first rows (history seeded). */
  #whenReady(timeline: ConversationTimeline): Promise<void> {
    if (timeline.state.ready) return Promise.resolve();
    return new Promise((resolve) => {
      const off = timeline.subscribe(() => {
        if (!timeline.state.ready) return;
        off();
        resolve();
      });
    });
  }
}
