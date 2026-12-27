/**
 * A reply's and a conversation's token use, as a server reports it: a finished reply carries `Message.usage`, a
 * conversation record its totals and the context the next request carries (`Conversation.usage`), estimated from the
 * text (about four characters a token) and priced with MOCK_PRICING. On the boot path (every reply and conversation
 * record goes through it), so it lives apart from the agents fragment's knowledge replies (./agent-replies.ts).
 */
import type { Conversation, ConversationUsage, Message, MessageUsage } from '../../contract/index.ts';
import { DEFAULT_MODEL_ID, MOCK_MODELS } from '../../../mocks/chat.mock.ts';
import { estimateTokens, MOCK_PRICING } from '../../../mocks/usage.mock.ts';
import type { ThreadStore } from '../mock-store.ts';

const cost = (input: number, output: number): number =>
  Math.round((input * MOCK_PRICING.inputPerMillion + output * MOCK_PRICING.outputPerMillion) / 1_000_000);

/** A finished reply with its token use: the thread before it is its input, its text the output. */
export function withUsage(message: Message, thread: ThreadStore): Message {
  if (message.role !== 'assistant') return message;
  let input = 0;
  for (let position = 1; position < message.position; position += 1) {
    input += estimateTokens(thread.at(position)?.content ?? '');
  }
  const output = estimateTokens(message.content);
  const usage: MessageUsage = { inputTokens: input, outputTokens: output, costMicros: cost(input, output) };
  return { ...message, usage };
}

/** Messages read exactly when estimating a conversation's usage; older ones count at their average (huge threads). */
const USAGE_WINDOW = 200;

/** A conversation record with its usage, from its active path (generated messages count by their text). */
export function withConversationUsage(record: Conversation, thread: ThreadStore | undefined): Conversation {
  if (record.kind !== 'assistant' || thread === undefined) return record;
  let context = 0;
  let input = 0;
  let output = 0;
  let model = DEFAULT_MODEL_ID;
  const first = Math.max(1, thread.total - USAGE_WINDOW + 1);
  for (let position = first; position <= thread.total; position += 1) {
    const message = thread.at(position);
    if (message === undefined) continue;
    const tokens = estimateTokens(message.content);
    if (message.role === 'assistant') {
      input += message.usage?.inputTokens ?? context;
      output += message.usage?.outputTokens ?? tokens;
      if (message.model !== undefined) model = message.model;
    }
    context += tokens;
  }
  if (first > 1 && thread.total > first - 1) {
    const read = thread.total - first + 1;
    const scale = (first - 1) / read;
    context += Math.round(context * scale);
    input += Math.round(input * scale);
    output += Math.round(output * scale);
  }
  const window = MOCK_MODELS.find((item) => item.id === model)?.contextWindow ?? 128_000;
  const usage: ConversationUsage = {
    contextTokens: context,
    contextWindow: window,
    inputTokens: input,
    outputTokens: output,
    costMicros: cost(input, output),
    currency: MOCK_PRICING.currency,
  };
  return { ...record, usage };
}
