/**
 * A Chat-tab chat's settings keep its session out of memory learning (one chat, step 14b follow-up): a temporary
 * session, or one with memory off, is never learned from, the same rule as a temporary Chat-tab conversation
 * (./sources.ts); a normal session still is. Local SQLite, the real routes.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeSession } from '../../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../../auth/local.ts';
import { serverExclusions } from './sources.ts';

describe('learning from a session honours its chat settings', () => {
  let t: TestServer;
  beforeAll(async () => {
    t = await testServer({ LLM_FAKE_DELAY_MS: '1', CUCK_QUALITY_ARM: 'tierA' });
  });
  afterAll(async () => {
    await t.close();
  });

  const chat = async (body: Record<string, unknown>): Promise<CodeSession> => {
    const response = await t.request('POST', '/v1/code/chats', { body });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<CodeSession>();
  };
  const excluded = (id: string) =>
    serverExclusions(t.handle.db, LOCAL_ORG_ID).excluded({ kind: 'session', id, personId: LOCAL_USER_ID });

  it('skips a temporary session and a memory-off one, and still learns from a normal one', async () => {
    expect(await excluded((await chat({})).id)).toBeNull();
    expect(await excluded((await chat({ temporary: true })).id)).toMatch(/temporary/);
    const off = await chat({});
    const patched = await t.request('PATCH', `/v1/code/sessions/${off.id}`, { body: { useMemory: false } });
    expect(patched.statusCode, patched.body).toBe(200);
    expect(await excluded(off.id)).toMatch(/memory/);
  });
});
