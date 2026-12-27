/**
 * Pictures in a projectless chat are seen (2026-11-24), in local mode on SQLite through the real routes with a
 * scripted model behind the chat's payer: a picture attached to a chat with no project reaches the model's request as
 * an image block of that message (and of the same message on the next turn); a text file stays inline text, any other
 * file is named only. Negative control: with `withPictures` taken off the chat's model (./agent.ts), the request holds
 * no image block and the test fails.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Attachment, Conversation, ConversationContext } from '../../../src/api/contract/index.ts';
import type { ModelEvent, ModelRequest } from '../../core/llm/types.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { ENV_ACCOUNT_IDS } from '../accounts/env-accounts.ts';
import { LOCAL_USER_ID } from '../auth/local.ts';
import { chatBillingSeam } from './billing.ts';

const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 3, 0, 0, 0, 2, 8, 6, 0,
  0, 0,
]);

async function* plain(): AsyncGenerator<ModelEvent> {
  await Promise.resolve();
  yield { type: 'text', text: 'I see it.' };
  yield { type: 'done', reason: 'stop' };
}

describe('pictures in a projectless chat reach the model', () => {
  let t: TestServer;
  const requests: ModelRequest[] = [];
  beforeAll(async () => {
    t = await testServer({
      LLM_FAKE_DELAY_MS: '1',
      ANTHROPIC_API_KEY: 'sk-ant-pictures-test',
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:9',
    });
    chatBillingSeam.providerFor = () => ({
      id: 'fake',
      stream(request: ModelRequest) {
        requests.push(request);
        return plain();
      },
    });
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
  const upload = async (bytes: Uint8Array, name: string, mimeType: string): Promise<Attachment> => {
    const session = await call<{ uploadId: string }>('POST', '/v1/uploads', {
      name,
      mimeType,
      sizeBytes: bytes.length,
    });
    const put = await t.request('PUT', `/v1/uploads/${session.uploadId}/chunks/0`, {
      body: Buffer.from(bytes),
      headers: { 'content-type': 'application/octet-stream' },
    });
    expect(put.statusCode, put.body).toBe(204);
    return call<Attachment>('POST', `/v1/uploads/${session.uploadId}/complete`);
  };
  const send = (conversationId: string, content: string, attachmentIds: string[] = []) =>
    t.request('POST', `/v1/conversations/${conversationId}/messages`, {
      body: { clientMessageId: randomUUID(), assistantClientMessageId: randomUUID(), content, attachmentIds },
    });
  const imageBlocks = (request: ModelRequest | undefined) =>
    (request?.messages ?? []).flatMap((message) => message.content.filter((part) => part.type === 'image'));

  it('a picture is an image block of its message, on that turn and the next; other files keep their behaviour', async () => {
    const conversation = await call<Conversation>('POST', '/v1/conversations', {});
    const picture = await upload(PNG, 'dot.png', 'image/png');
    const notes = await upload(new TextEncoder().encode('the notes'), 'notes.txt', 'text/plain');
    const zip = await upload(Uint8Array.from([0x50, 0x4b, 3, 4]), 'a.zip', 'application/zip');
    requests.length = 0;
    const first = await send(conversation.id, 'what is in this?', [picture.id, notes.id, zip.id]);
    expect(first.statusCode, first.body).toBe(200);
    const context = await call<ConversationContext>('GET', `/v1/conversations/${conversation.id}/context`);
    expect(context.agent?.projectless).toBe(true);
    const request = requests[0];
    expect(imageBlocks(request)).toHaveLength(1);
    const text = (request?.messages ?? [])
      .flatMap((message) => message.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])))
      .join('\n');
    expect(text).toContain('the notes');
    expect(text).toContain('a.zip');
    expect(text).toContain('not readable here');
    // The next turn re-sends the history: the picture is still in its message.
    requests.length = 0;
    expect((await send(conversation.id, 'and the left corner?')).statusCode).toBe(200);
    expect(imageBlocks(requests[0])).toHaveLength(1);
  }, 60_000);
});
