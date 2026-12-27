/**
 * The mock assistant's app replies: "make me a habit tracker" and "a quote calculator" create a valid app on the
 * first `create_app` call; "an expense log" plays the repair loop (a refused call whose tool result lists the
 * issues, then a repaired call that is accepted). The app exists in the apps API, written by the assistant, and the
 * reply's `app` part names it. Every streamed event passes the HTTP schema.
 */
import { afterEach, describe, expect, it } from 'vitest';
import {
  validateAppDocument,
  type Id,
  type MessagePart,
  type StreamLifecycleEvent,
  type StreamOutcome,
} from '../../../../src/api/contract/index.ts';
import type { StreamStartParams } from '../../../../src/api/protocol.ts';
import { streamEventSchema } from '../../../../src/api/worker/http/chat.ts';
import { APP_REPLIES, APP_REPLY_TEMPLATE_ID } from '../../../../src/mocks/app-replies.mock.ts';
import { backend, ctx, disposeMockBackends } from '../../api/mock-harness.ts';

afterEach(() => {
  disposeMockBackends();
});

function ask(conversationId: Id, content: string, at: number): StreamStartParams {
  return {
    streamId: `app-${String(at)}`,
    kind: 'send',
    conversationId,
    request: { clientMessageId: `user-${String(at)}`, assistantClientMessageId: `reply-${String(at)}`, content },
  };
}

function partsOf(outcome: StreamOutcome): readonly MessagePart[] {
  const message = outcome.kind === 'error' ? outcome.partial : outcome.message;
  return message?.parts ?? [];
}

async function run(content: string) {
  const api = backend();
  const conversation = await api.createConversation({}, ctx());
  const seen: StreamLifecycleEvent[] = [];
  const outcome = await api.startStream(ask(conversation.id, content, 1), {
    ...ctx(),
    onEvent: (event) => seen.push(event),
  });
  for (const event of seen) expect(streamEventSchema.parse(event)).toEqual(event);
  return { api, outcome, parts: partsOf(outcome) };
}

describe('the chat app replies', () => {
  it.each([
    ['Make me a habit tracker', 'Habit tracker'],
    ['Can you build a quote calculator?', 'Quote calculator'],
  ])('“%s” creates a valid app on the first call', async (content, title) => {
    const { api, parts } = await run(content);
    const calls = parts.filter((part) => part.type === 'tool_call');
    const results = parts.filter((part) => part.type === 'tool_result');
    expect(calls).toHaveLength(1);
    expect(results).toMatchObject([{ isError: false }]);
    const app = parts.find((part) => part.type === 'app');
    if (app?.type !== 'app') throw new Error('no app part');
    expect(app).toMatchObject({ action: 'created', title, version: 1 });
    expect(app.appId).not.toBe(APP_REPLY_TEMPLATE_ID);
    // The tool result names the real app too.
    expect(results[0]?.type === 'tool_result' && JSON.parse(results[0].output)).toEqual({
      appId: app.appId,
      version: 1,
    });
    const hosted = await api.getApp(app.appId, {}, ctx());
    expect(validateAppDocument(hosted.document).ok).toBe(true);
    const versions = await api.listAppVersions(app.appId, ctx());
    expect(versions.items).toMatchObject([{ version: 1, author: 'assistant' }]);
  });

  it('“an expense log” repairs its first call from the validator’s issues', async () => {
    const { api, parts } = await run('I need an expense log for the trip');
    const results = parts.flatMap((part) => (part.type === 'tool_result' ? [part] : []));
    expect(parts.filter((part) => part.type === 'tool_call')).toHaveLength(2);
    expect(results.map((part) => part.isError)).toEqual([true, false]);
    const refusal = results[0]?.output ?? '';
    expect(refusal).toContain('document.blocks[1].collection: unknown collection "expense"');
    expect(refusal).toContain('unknown field "amout"');
    const app = parts.find((part) => part.type === 'app');
    if (app?.type !== 'app') throw new Error('no app part');
    expect(app.summary).toBe(APP_REPLIES.expenseLog.summary);
    await expect(api.getApp(app.appId, {}, ctx())).resolves.toMatchObject({ title: 'Expense log' });
  });

  it('any other send is an ordinary reply that creates nothing', async () => {
    const { api, parts } = await run('Explain it briefly.');
    expect(parts.some((part) => part.type === 'app')).toBe(false);
    const mine = await api.listApps({}, ctx());
    expect(mine.items.every((item) => item.id.startsWith('app-'))).toBe(true);
  });
});
