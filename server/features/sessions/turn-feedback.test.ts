/**
 * Proof (one chat, step 14c; re-typed from e7810a7c3: every Chat-tab feature is a feature of the one chat): a reply's thumbs.
 * Through the REAL server (SQLite, its routes, its sessions) and a scripted model; no vendor key, no billed call.
 *
 *   A  a reply of a chat on sessions is rated up, the transcript's page and the message read whole carry it; rated down
 *      with a reason (by its reply id, what a reply that has just finished is known by), they carry that; cleared, none
 *   B  the person's words take no rating (400), a reply that is not there is 404
 *   C  Delete moves the session to the Trash (25a494aa9) and its ratings stay with it (Restore brings it back as it
 *      was); purging it ("Delete forever") takes them (the foreign key's cascade)
 *
 * Negative control: on the code before this change `setCodeMessageFeedback` is no route (A and B answer 404 at the
 * first rating, not 200 and 400), and no page carries `feedback`.
 */
import type { ModelEvent, ModelPort } from '@cuckcode/agent-runtime';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import type { CodeSession, CursorPage, Message, SetMessageFeedbackResult } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { setSessionHosting } from './hosting.ts';

const model: ModelPort = {
  // eslint-disable-next-line @typescript-eslint/require-await -- a stream that answers at once
  async *stream(request) {
    yield { type: 'text.delta', text: 'a fine answer' };
    const done: ModelEvent = {
      type: 'done',
      stopReason: 'end_turn',
      modelId: request.modelId ?? 'default-model',
      tier: 'standard',
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
      hops: [],
    };
    yield done;
  },
};

describe('the one chat rates its replies', () => {
  const TOKEN = randomBytes(24).toString('hex');
  let t: TestServer;
  let root: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'one-chat-feedback-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root });
    setSessionHosting(t.built.services, {
      model: () => model,
      toolHost: () => Promise.resolve({ host: createMemoryToolHost({ files: {} }), dispose: () => Promise.resolve() }),
    });
  });
  afterAll(async () => {
    setSessionHosting(t.built.services, null);
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  async function call<T>(method: string, url: string, body?: unknown, status = 200): Promise<T> {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    expect(response.statusCode, response.body).toBe(status);
    return (response.body === '' ? null : response.json<T>()) as T;
  }
  /** Sends `content` and answers the reply's run key. */
  async function send(sessionId: string, content: string): Promise<string> {
    const key = `r-${randomBytes(4).toString('hex')}`;
    const response = await t.request('POST', `/v1/code/sessions/${sessionId}/messages`, {
      token: TOKEN,
      body: { clientMessageId: `${key}-q`, assistantClientMessageId: key, content },
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.body).toContain('message.completed');
    return key;
  }
  const transcript = async (sessionId: string): Promise<readonly Message[]> =>
    (await call<CursorPage<Message>>('GET', `/v1/code/sessions/${sessionId}/messages?limit=50`)).data;
  const replyOf = async (sessionId: string): Promise<Message> => {
    const found = (await transcript(sessionId)).find((message) => message.role === 'assistant');
    if (found === undefined) throw new Error('no reply');
    return found;
  };
  const rate = (sessionId: string, messageId: string, body: unknown, status = 200) =>
    call<SetMessageFeedbackResult>(
      'POST',
      `/v1/code/sessions/${sessionId}/messages/${encodeURIComponent(messageId)}/feedback`,
      body,
      status,
    );

  it('A: a reply rated up, then down with a reason (by its reply id), then cleared', async () => {
    const chat = await call<CodeSession>('POST', '/v1/code/chats', { title: 'rated' });
    const runKey = await send(chat.id, 'tell me something');
    const reply = await replyOf(chat.id);
    expect(reply.feedback).toBeUndefined();

    expect(await rate(chat.id, reply.id, { value: 'up' })).toEqual({ messageId: reply.id, value: 'up', reason: null });
    expect((await replyOf(chat.id)).feedback).toEqual({ value: 'up', reason: null });
    expect(
      (await call<Message>('GET', `/v1/code/sessions/${chat.id}/messages/${encodeURIComponent(reply.id)}`)).feedback,
    ).toEqual({ value: 'up', reason: null });

    expect((await rate(chat.id, runKey, { value: 'down', reason: ' inaccurate ' })).reason).toBe('inaccurate');
    expect((await replyOf(chat.id)).feedback).toEqual({ value: 'down', reason: 'inaccurate' });

    expect((await rate(chat.id, reply.id, { value: null })).value).toBeNull();
    expect((await replyOf(chat.id)).feedback).toBeUndefined();
  });

  it('B: the person’s words take none, and a reply that is not there is not found', async () => {
    const chat = await call<CodeSession>('POST', '/v1/code/chats', { title: 'not rated' });
    await send(chat.id, 'hello');
    const words = (await transcript(chat.id)).find((message) => message.role === 'user');
    expect(words?.id.endsWith(':in')).toBe(true);
    await rate(chat.id, words?.id ?? '', { value: 'up' }, 400);
    await rate(chat.id, 'no-such-reply', { value: 'up' }, 404);
  });

  it('C: the Trash keeps the ratings; purging the session takes them', async () => {
    const chat = await call<CodeSession>('POST', '/v1/code/chats', { title: 'deleted' });
    await send(chat.id, 'one more');
    await rate(chat.id, (await replyOf(chat.id)).id, { value: 'up' });
    const count = async (): Promise<number> =>
      (
        await sql<{ n: number }>`select count(*) as n from agent_turn_feedback where session_id = ${chat.id}`.execute(
          t.handle.db,
        )
      ).rows[0]?.n ?? -1;
    expect(await count()).toBe(1);
    await call('DELETE', `/v1/code/sessions/${chat.id}`, undefined, 204);
    // In the Trash: kept, so a Restore brings the session back with its ratings.
    expect(await count()).toBe(1);
    expect(await call<{ purged: number }>('DELETE', `/v1/code/trash/${chat.id}`)).toEqual({ purged: 1 });
    await t.runJobs();
    const left = await sql<{ n: number }>`select count(*) as n from agent_sessions where id = ${chat.id}`.execute(
      t.handle.db,
    );
    expect(left.rows[0]?.n).toBe(0);
    expect(await count()).toBe(0);
  });
});
