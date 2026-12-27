/**
 * What the mock keeps for messenger mode besides the conversations and timelines (ChatStore): who reacted with
 * what, thread replies, everyone's read and delivery markers. Shared by the messaging endpoints (./messaging.ts)
 * and the simulation of other people (./messenger-sim.ts). Lives as long as the backend.
 */
import type { Conversation, Id, Message, ReactionSummary, ReadMarker } from '../../contract/index.ts';
import type { MockDataset } from '../../../mocks/index.ts';
import { MOCK_ME } from '../../../mocks/people.mock.ts';
import { resolvePlaceholders, type PlaceholderValues } from '../../../mocks/placeholders.ts';
import { MOCK_DIRECT_CONVERSATION, MOCK_DIRECT_PERSON } from '../../../mocks/realtime.mock.ts';
import type { ChatStore } from './chat-store.ts';

interface Marker {
  read: Id | null;
  delivered: Id | null;
}

export class MessengerState {
  readonly #chat: ChatStore;
  readonly #placeholders: PlaceholderValues;
  /** Message id → emoji → who (in the order the emoji was first used). */
  readonly #reactions = new Map<Id, Map<string, Set<Id>>>();
  /** Thread root id → its replies, ascending. */
  readonly #replies = new Map<Id, Message[]>();
  /** Conversation id → person id → markers (other people only; the user's own is the record's). */
  readonly #markers = new Map<Id, Map<Id, Marker>>();
  /** Client ids of posts already stored → the stored message (a retried post answers the first one). */
  readonly #posted = new Map<string, Message>();

  constructor(data: MockDataset, chat: ChatStore, placeholders: PlaceholderValues) {
    this.#chat = chat;
    this.#placeholders = placeholders;
    const { messaging } = data;
    for (const seeded of messaging.reactions) {
      this.#reactions.set(
        seeded.messageId,
        new Map(seeded.reactions.map((reaction) => [reaction.emoji, new Set(reaction.by)])),
      );
    }
    for (const [rootId, replies] of Object.entries(messaging.replies)) this.#replies.set(rootId, [...replies]);
    for (const [conversationId, markers] of Object.entries(messaging.markers)) {
      this.#markers.set(
        conversationId,
        new Map(
          markers.map((marker): [Id, Marker] => [
            marker.personId,
            { read: marker.readMessageId, delivered: marker.deliveredMessageId },
          ]),
        ),
      );
    }
  }

  // ── conversations ─────────────────────────────────────────────────────────────────────────────

  /**
   * The direct conversation with `personId`, if there is one. The realtime simulation's person (Sam) gets theirs
   * on demand (the same `conv-direct-sam` the dev hook plays in), so asking twice never makes two.
   */
  directWith(personId: Id | undefined): Conversation | undefined {
    if (personId === undefined) return undefined;
    const all = this.#chat.conversations.summaries();
    for (let index = 0; index < all.length; index += 1) {
      const summary = all.at(index);
      if (summary.kind === 'direct' && summary.participants.some((person) => person.id === personId)) {
        return this.#chat.conversations.get(summary.id);
      }
    }
    if (personId !== MOCK_DIRECT_PERSON.id) return undefined;
    this.#chat.ensure(resolvePlaceholders(MOCK_DIRECT_CONVERSATION, this.#placeholders));
    return this.#chat.conversations.get(MOCK_DIRECT_CONVERSATION.id);
  }

  /** A message of the conversation's timeline or of one of its threads. */
  find(conversationId: Id, messageId: Id): Message | undefined {
    const inTimeline = this.#chat.conversations.thread(conversationId)?.find(messageId);
    if (inTimeline) return inTimeline;
    for (const replies of this.#replies.values()) {
      const found = replies.find((reply) => reply.id === messageId && reply.conversationId === conversationId);
      if (found) return found;
    }
    return undefined;
  }

  /** Stores a changed message where it lives (the timeline, or its thread). */
  replace(message: Message): void {
    if (message.threadId !== undefined) {
      const replies = this.#replies.get(message.threadId);
      const at = replies?.findIndex((reply) => reply.id === message.id) ?? -1;
      if (replies && at >= 0) replies[at] = message;
      return;
    }
    this.#chat.conversations.thread(message.conversationId)?.replace(message);
  }

  // ── posts ─────────────────────────────────────────────────────────────────────────────────────

  /** The message an earlier post with this client id stored (idempotent retries). */
  posted(clientMessageId: string): Message | undefined {
    return this.#posted.get(clientMessageId);
  }

  rememberPost(clientMessageId: string, message: Message): void {
    this.#posted.set(clientMessageId, message);
  }

  // ── threads ───────────────────────────────────────────────────────────────────────────────────

  replies(rootId: Id): readonly Message[] {
    return this.#replies.get(rootId) ?? [];
  }

  /** Appends a reply (its position must be the next one) and returns the root's new thread summary. */
  addReply(reply: Message & { readonly threadId: Id }): void {
    const replies = this.#replies.get(reply.threadId) ?? [];
    replies.push(reply);
    this.#replies.set(reply.threadId, replies);
  }

  // ── reactions ─────────────────────────────────────────────────────────────────────────────────

  /** The summary of a message's reactions for the user, most used first (ties: the order they were first used). */
  reactionsOf(messageId: Id): ReactionSummary[] {
    const byEmoji = this.#reactions.get(messageId);
    if (!byEmoji) return [];
    return [...byEmoji]
      .filter(([, people]) => people.size > 0)
      .map(([emoji, people]) => ({ emoji, count: people.size, reactedByMe: people.has(MOCK_ME.id) }))
      .sort((a, b) => b.count - a.count);
  }

  /** Adds or removes `personId`'s reaction. Returns the new summary. */
  react(messageId: Id, emoji: string, personId: Id, reacted: boolean): ReactionSummary[] {
    let byEmoji = this.#reactions.get(messageId);
    if (!byEmoji) {
      byEmoji = new Map();
      this.#reactions.set(messageId, byEmoji);
    }
    const people = byEmoji.get(emoji) ?? new Set<Id>();
    if (reacted) people.add(personId);
    else people.delete(personId);
    if (people.size === 0) byEmoji.delete(emoji);
    else byEmoji.set(emoji, people);
    return this.reactionsOf(messageId);
  }

  // ── markers ───────────────────────────────────────────────────────────────────────────────────

  markers(conversationId: Id): ReadMarker[] {
    const byPerson = this.#markers.get(conversationId);
    if (!byPerson) return [];
    return [...byPerson].map(([personId, marker]) => ({
      personId,
      readMessageId: marker.read,
      deliveredMessageId: marker.delivered,
    }));
  }

  /** Moves someone's marker (`read` moves `delivered` along: what was read was received). */
  mark(conversationId: Id, personId: Id, kind: 'read' | 'delivered', messageId: Id): void {
    let byPerson = this.#markers.get(conversationId);
    if (!byPerson) {
      byPerson = new Map();
      this.#markers.set(conversationId, byPerson);
    }
    const marker = byPerson.get(personId) ?? { read: null, delivered: null };
    if (kind === 'read') marker.read = messageId;
    marker.delivered = messageId;
    byPerson.set(personId, marker);
  }
}
