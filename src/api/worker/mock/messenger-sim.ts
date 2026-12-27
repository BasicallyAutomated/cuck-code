/**
 * Other people, simulated (messenger mode): what happens after the user posts, so the demo feels alive and the e2e
 * suite has something to wait for. Paced by MESSENGER_TIMING (src/mocks/messaging.mock.ts) and `latencyScale`:
 *
 *  1. the post reaches everyone else (`delivered`, for each other person);
 *  2. in a direct or group conversation one of them reads it (`read`), types (`typing` on, then off) and answers
 *     (`message.created` + `conversation.updated`, one more unread); a channel only delivers and reads;
 *  3. an answer still unread a moment later (the user's read marker is behind it) becomes a notification
 *     (`notification.created`, stored in the inbox): every unread direct message, and a mention (`@robin`) anywhere.
 *
 * One answer at a time per conversation: posting again while someone is typing only delivers and reads. Thread
 * replies are delivered and read, never answered. Events go out over the realtime link, so while the simulated
 * connection is down they are lost (the client resyncs) — what was stored stays stored.
 */
import type { Conversation, Id, Message, Participant } from '../../contract/index.ts';
import { toSummary } from '../../../mocks/chat.mock.ts';
import {
  MESSENGER_ANSWERS,
  MESSENGER_TIMING,
  MOCK_ME_HANDLE,
  messageNotification,
} from '../../../mocks/messaging.mock.ts';
import { MOCK_ME } from '../../../mocks/people.mock.ts';
import { sleep } from '../delay.ts';
import type { MockContext } from './context.ts';

export class MessengerSim {
  readonly #mock: MockContext;
  /** Conversations where someone is about to answer. */
  readonly #answering = new Set<Id>();
  /** Answers given so far (they cycle through MESSENGER_ANSWERS). */
  #answers = 0;
  /** Per group: who answered last (the next member answers next time). */
  readonly #turns = new Map<Id, number>();

  constructor(mock: MockContext) {
    this.#mock = mock;
  }

  /** The user posted `message` in `conversation`: play what the others do. Never throws; stops with the backend. */
  afterPost(conversation: Conversation, message: Message): void {
    void this.#play(conversation, message).catch(() => undefined);
  }

  async #play(conversation: Conversation, message: Message): Promise<void> {
    const { messenger, realtime } = this.#mock;
    const others = conversation.participants.filter((person) => person.id !== MOCK_ME.id && person.kind === 'user');
    if (others.length === 0) return;
    const conversationId = conversation.id;
    const thread = message.threadId !== undefined;

    let elapsed = 0;
    const until = async (at: number): Promise<void> => {
      await sleep(this.#mock.latency(at - elapsed), realtime.lifetime);
      elapsed = at;
    };

    await until(MESSENGER_TIMING.deliveredMs);
    // A thread reply moves no timeline marker (markers are about the conversation's own messages).
    if (!thread) {
      for (const person of others) {
        messenger.mark(conversationId, person.id, 'delivered', message.id);
        realtime.push({ type: 'delivered', conversationId, personId: person.id, messageId: message.id });
      }
    }

    const reader = this.#nextResponder(conversation, others);
    await until(MESSENGER_TIMING.readMs);
    if (!thread) {
      messenger.mark(conversationId, reader.id, 'read', message.id);
      realtime.push({ type: 'read', conversationId, personId: reader.id, messageId: message.id });
    }

    if (thread || conversation.kind === 'channel' || this.#answering.has(conversationId)) return;
    this.#answering.add(conversationId);
    try {
      await until(MESSENGER_TIMING.typingMs);
      realtime.push({ type: 'typing', conversationId, personId: reader.id, typing: true });
      await until(MESSENGER_TIMING.answerMs);
      realtime.push({ type: 'typing', conversationId, personId: reader.id, typing: false });
      const answer = this.#answer(conversationId, reader);
      if (!answer) return;
      await until(MESSENGER_TIMING.answerMs + MESSENGER_TIMING.notifyMs);
      this.#notifyIfUnread(conversationId, reader, answer);
    } finally {
      this.#answering.delete(conversationId);
    }
  }

  /** The other person of a direct conversation; in a group, each member in turn. */
  #nextResponder(conversation: Conversation, others: readonly Participant[]): Participant {
    if (conversation.kind === 'direct' || others.length === 1) return others[0] ?? MOCK_ME;
    const turn = ((this.#turns.get(conversation.id) ?? -1) + 1) % others.length;
    this.#turns.set(conversation.id, turn);
    return others[turn] ?? MOCK_ME;
  }

  /** Stores and announces an answer from `author`; returns it (undefined when the conversation is gone). */
  #answer(conversationId: Id, author: Participant): Message | undefined {
    const { chat, messenger, realtime } = this.#mock;
    const record = chat.conversations.get(conversationId);
    const timeline = chat.conversations.thread(conversationId);
    if (!record || !timeline) return undefined;
    const text = MESSENGER_ANSWERS[this.#answers % MESSENGER_ANSWERS.length] ?? '';
    this.#answers += 1;
    const previous = timeline.at(timeline.total);
    const message: Message = {
      id: this.#mock.newId(),
      conversationId,
      role: 'user',
      author: { kind: 'user', id: author.id },
      content: text,
      status: 'complete',
      position: timeline.total + 1,
      createdAt: this.#mock.iso(),
      ...(previous ? { parentId: previous.id } : {}),
    };
    timeline.append(message);
    chat.touch(conversationId, message);
    const touched = chat.conversations.get(conversationId);
    if (touched) chat.conversations.put({ ...touched, unreadCount: touched.unreadCount + 1 });
    messenger.mark(conversationId, author.id, 'read', message.id);
    realtime.push({ type: 'message.created', message });
    const updated = chat.conversations.get(conversationId);
    if (updated) realtime.push({ type: 'conversation.updated', conversation: toSummary(updated) });
    return message;
  }

  /** A direct message, or a mention of the user, that is still unread: a notification. */
  #notifyIfUnread(conversationId: Id, author: Participant, message: Message): void {
    const { chat, inbox, realtime } = this.#mock;
    const record = chat.conversations.get(conversationId);
    const timeline = chat.conversations.thread(conversationId);
    if (!record || !timeline) return;
    const readUpTo = record.lastReadMessageId === null ? 0 : (timeline.find(record.lastReadMessageId)?.position ?? 0);
    if (readUpTo >= message.position) return;
    const mention = message.content.toLocaleLowerCase().includes(`@${MOCK_ME_HANDLE}`);
    if (record.kind !== 'direct' && !mention) return;
    const notification = messageNotification(
      this.#mock.newId(),
      record.kind === 'direct' ? 'message' : 'mention',
      author,
      record,
      message,
    );
    inbox.push(notification);
    realtime.push({ type: 'notification.created', notification });
  }
}
