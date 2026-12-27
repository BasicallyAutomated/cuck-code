/**
 * The model picked on the Chat tab's New chat screen carries into the chat's session (one chat, lane 15d item 6):
 * `startProjectlessChat { modelId }` keeps it as the session's model (./choice.ts), the one its turns run with
 * (`savedChoiceOver`), so the chat answers on the model the person chose before it existed. Through the real routes,
 * local SQLite.
 *
 * Fails before: the start dropped the field (the chat answered on the defaults; the session's `modelId` was null).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeSession } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';

describe('a new chat’s model (local mode)', () => {
  let t: TestServer;
  beforeAll(async () => {
    t = await testServer({ LLM_FAKE_DELAY_MS: '1' });
  });
  afterAll(async () => {
    await t.close();
  });

  async function call<T>(method: string, url: string, body?: Record<string, unknown>): Promise<T> {
    const response = await t.request(method, url, body === undefined ? {} : { body });
    expect(response.statusCode, `${method} ${url}: ${response.body}`).toBe(200);
    return response.json<T>();
  }

  it('keeps the model picked at the start on the session, for its answer and every read', async () => {
    const chat = await call<CodeSession>('POST', '/v1/code/chats', { modelId: 'fake/echo' });
    expect(chat.modelId).toBe('fake/echo');
    const read = await call<CodeSession>('GET', `/v1/code/sessions/${chat.id}`);
    expect(read.modelId).toBe('fake/echo');
  });

  it('a start that names no model leaves the defaults', async () => {
    const chat = await call<CodeSession>('POST', '/v1/code/chats', {});
    expect(chat.modelId ?? null).toBeNull();
  });
});
