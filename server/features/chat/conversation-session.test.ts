/**
 * A Chat-tab conversation names its session (one-chat step 15): `session.id` is the agent session its replies run in,
 * and `session.imported` is true once the conversation was brought into it (server/scripts/chat-import.ts). The Chat tab
 * opens an imported conversation as its session and keeps a conversation not imported yet on the chat store's view
 * (the time between a deploy and the import), hiding its session from its list so nothing shows twice.
 * Negative control: before this change a conversation said nothing of its session (the client could not tell).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Conversation, ConversationSummary, CursorPage } from '../../../src/api/contract/index.ts';
import type { ModelEvent } from '../../core/llm/types.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { ENV_ACCOUNT_IDS } from '../accounts/env-accounts.ts';
import { LOCAL_USER_ID } from '../auth/local.ts';
import { importChats } from '../sessions/chat-import.ts';
import { chatBillingSeam } from './billing.ts';

async function* answer(): AsyncGenerator<ModelEvent> {
  await Promise.resolve();
  yield { type: 'text', text: 'an answer' };
  yield { type: 'done', reason: 'stop' };
}

describe('a conversation’s session', () => {
  let t: TestServer;
  beforeAll(async () => {
    t = await testServer({
      LLM_FAKE_DELAY_MS: '1',
      ANTHROPIC_API_KEY: 'sk-ant-conv-session',
      CUCK_QUALITY_ARM: 'tierA',
    });
    chatBillingSeam.providerFor = () => ({ id: 'fake', stream: answer });
    const pool = await t.request('PUT', '/v1/ai-pools', {
      body: { level: 'person', ownerId: LOCAL_USER_ID, accountIds: [ENV_ACCOUNT_IDS.anthropic], borrowFrom: null },
    });
    expect(pool.statusCode, pool.body).toBe(200);
  });
  afterAll(async () => {
    chatBillingSeam.providerFor = undefined;
    await t.close();
  });

  const call = async <T>(method: string, url: string, body?: Record<string, unknown>): Promise<T> => {
    const response = await t.request(method, url, body === undefined ? {} : { body });
    expect(response.statusCode, `${method} ${url}: ${response.body}`).toBe(200);
    return response.json<T>();
  };

  it('is absent before a reply, names the session after one, and says imported once brought in', async () => {
    const chat = await call<Conversation>('POST', '/v1/conversations', {});
    expect(chat.session).toBeUndefined();
    const sent = await t.request('POST', `/v1/conversations/${chat.id}/messages`, {
      body: { clientMessageId: randomUUID(), assistantClientMessageId: randomUUID(), content: 'hello' },
    });
    expect(sent.body).toContain('message.completed');

    const before = await call<Conversation>('GET', `/v1/conversations/${chat.id}`);
    expect(before.session?.imported).toBe(false);
    expect(typeof before.session?.id).toBe('string');
    const listed = await call<CursorPage<ConversationSummary>>('GET', '/v1/conversations?kind=assistant&limit=50');
    expect(listed.data.find((one) => one.id === chat.id)?.session).toEqual(before.session);

    await importChats(t.built.services, { dryRun: false });
    const after = await call<Conversation>('GET', `/v1/conversations/${chat.id}`);
    expect(after.session).toEqual({ id: before.session?.id, imported: true });
  });
});
