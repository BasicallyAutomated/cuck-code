/**
 * Writes a message at the end of a conversation's thread the way the server does when something other than a send
 * adds one (a voice turn, a call's log line): next position, parented on the latest message, the record touched.
 * Announces it with `message.created` (and `conversation.updated`) while the realtime connection is open.
 */
import type { Id, Message, MessagePart, MessageRole } from '../../contract/index.ts';
import { toSummary } from '../../../mocks/chat.mock.ts';
import type { MockContext } from './context.ts';

export interface AppendedMessage {
  readonly role: MessageRole;
  readonly author: Message['author'];
  readonly content: string;
  readonly parts?: readonly MessagePart[];
}

export function appendMessage(mock: MockContext, conversationId: Id, input: AppendedMessage): Message | undefined {
  const thread = mock.chat.conversations.thread(conversationId);
  if (thread === undefined) return undefined;
  const previous = thread.at(thread.total);
  const message: Message = {
    id: mock.newId(),
    conversationId,
    role: input.role,
    content: input.content,
    status: 'complete',
    position: thread.total + 1,
    createdAt: mock.iso(),
    ...(input.author === undefined ? {} : { author: input.author }),
    ...(input.parts === undefined ? {} : { parts: input.parts }),
    ...(previous ? { parentId: previous.id } : {}),
  };
  thread.append(message);
  mock.chat.touch(conversationId, message);
  mock.realtime.push({ type: 'message.created', message });
  const record = mock.chat.conversations.get(conversationId);
  if (record) mock.realtime.push({ type: 'conversation.updated', conversation: toSummary(record) });
  return message;
}

/** Replaces a message written earlier (same position): a call's log line once the call ends. */
export function replaceMessage(mock: MockContext, message: Message): void {
  const thread = mock.chat.conversations.thread(message.conversationId);
  if (thread === undefined) return;
  thread.replace(message);
  mock.realtime.push({ type: 'message.updated', message });
}
