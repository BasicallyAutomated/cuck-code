/**
 * A zip attached to a chat with no project can come in as a new project (2026-12-11): the
 * model is told the zip's upload id and to call import_project with it. Negative control: before, it was told only
 * that the zip was not readable here, with no id to import it by.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Attachment, Conversation } from '../../../src/api/contract/index.ts';
import type { ModelEvent, ModelRequest } from '../../core/llm/types.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { ENV_ACCOUNT_IDS } from '../accounts/env-accounts.ts';
import { LOCAL_USER_ID } from '../auth/local.ts';
import { chatBillingSeam } from './billing.ts';

async function* plain(): AsyncGenerator<ModelEvent> {
  await Promise.resolve();
  yield { type: 'text', text: 'I see it.' };
  yield { type: 'done', reason: 'stop' };
}

describe('a zip attached to a chat with no project can be imported', () => {
  let t: TestServer;
  const requests: ModelRequest[] = [];
  beforeAll(async () => {
    t = await testServer({
      LLM_FAKE_DELAY_MS: '1',
      ANTHROPIC_API_KEY: 'sk-ant-zip-import-test',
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

  it('tells the model the zip’s upload id and to import it with import_project', async () => {
    const conversation = await call<Conversation>('POST', '/v1/conversations', {});
    const zip = await upload(Uint8Array.from([0x50, 0x4b, 3, 4]), 'sample.zip', 'application/zip');
    requests.length = 0;
    const sent = await send(conversation.id, 'import this', [zip.id]);
    expect(sent.statusCode, sent.body).toBe(200);
    const text = (requests[0]?.messages ?? [])
      .flatMap((message) => message.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])))
      .join('\n');
    expect(text).toContain(`upload id ${zip.id}`);
    expect(text).toContain('import_project');
  });
});
