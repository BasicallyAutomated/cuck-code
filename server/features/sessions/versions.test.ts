/**
 * A message's versions on sessions (one chat, step 14d; owner decision D1: keep the ‹n/m› navigator), in local mode on
 * SQLite through the real routes with a scripted model that echoes what it was asked:
 *
 *  1. an Edit as the page does it on main (a rewind to before the message, then a send) leaves the old version: the
 *     new words carry `versions` (both ids, the new one on show), the old words and what followed them are off the page;
 *  2. `switchCodeMessageVersion` to the old version brings it back with the conversation that followed it, and the next
 *     reply's history is that branch (the journal's `restore`), not the edited one;
 *  3. switching back shows the edit again; a version already on show changes nothing (`continues: null`).
 *
 * Fails on main before 14d: no `versions` on any message, and no switch route (404).
 */
import type { ModelPort, ModelRequest } from '@cuckcode/agent-runtime';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import type {
  CodeSession,
  CursorPage,
  Message,
  SwitchCodeMessageVersionResult,
} from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_MODULES } from '../index.ts';
import { setSessionHosting } from './hosting.ts';

const TOKEN = randomBytes(24).toString('hex');
const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const textOf = (message: ModelRequest['messages'][number] | undefined): string =>
  (message?.content ?? []).map((part) => (part.type === 'text' ? part.text : '')).join(' ');

describe('a message’s versions on sessions (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  const requests: ModelRequest[] = [];
  const model: ModelPort = {
    async *stream(request) {
      requests.push(request);
      await Promise.resolve();
      yield { type: 'text.delta', text: `said: ${textOf(request.messages.at(-1)).trim()}` };
      yield { type: 'done', stopReason: 'end_turn', modelId: 'scripted', tier: 'standard', usage, hops: [] };
    },
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-versions-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root, CUCK_QUALITY_ARM: 'tierA' }, LOCAL_MODULES);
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
    expect(response.statusCode, `${method} ${url}: ${response.body}`).toBe(status);
    return (response.body === '' ? null : response.json<T>()) as T;
  }
  async function send(sessionId: string, content: string): Promise<void> {
    const response = await t.request('POST', `/v1/code/sessions/${sessionId}/messages`, {
      token: TOKEN,
      body: { clientMessageId: randomUUID(), assistantClientMessageId: randomUUID(), content },
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.body).toContain('message.completed');
  }
  const page = async (sessionId: string): Promise<readonly Message[]> =>
    (await call<CursorPage<Message>>('GET', `/v1/code/sessions/${sessionId}/messages?limit=50`)).data;
  const words = (messages: readonly Message[]) => messages.map((message) => message.content);
  const show = (sessionId: string, messageId: string) =>
    call<SwitchCodeMessageVersionResult>(
      'POST',
      `/v1/code/sessions/${sessionId}/messages/${encodeURIComponent(messageId)}/show`,
    );

  it('an edit keeps the old version; switching brings it back with what followed, and switches back', async () => {
    const chat = await call<CodeSession>('POST', '/v1/code/chats', { title: 'Versions' });
    await send(chat.id, 'one');
    await send(chat.id, 'two');
    await send(chat.id, 'three');
    const before = await page(chat.id);
    expect(words(before)).toEqual(['one', 'said: one', 'two', 'said: two', 'three', 'said: three']);
    const original = before[2]?.id ?? '';

    // Edit "two" as the page does it: back to before it, then the new words.
    await call('POST', `/v1/code/sessions/${chat.id}/messages/${encodeURIComponent(original)}/rewind`, {
      restore: 'conversation',
    });
    await send(chat.id, 'two, edited');
    const edited = await page(chat.id);
    expect(words(edited)).toEqual(['one', 'said: one', 'two, edited', 'said: two, edited']);
    const edit = edited[2];
    expect(edit?.versions).toEqual({ ids: [original, edit?.id], index: 1 });
    expect(edited[0]?.versions).toBeUndefined();

    // Back to the first version: it returns with "three" and its reply, and the next reply reads that branch.
    expect((await show(chat.id, original)).continues).toBe('exact');
    const back = await page(chat.id);
    expect(words(back)).toEqual(['one', 'said: one', 'two', 'said: two', 'three', 'said: three']);
    expect(back[2]?.versions).toEqual({ ids: [original, edit?.id], index: 0 });
    requests.length = 0;
    await send(chat.id, 'four');
    const history = (requests[0]?.messages ?? []).map(textOf).join('\n');
    expect(history).toContain('three');
    expect(history).not.toContain('two, edited');

    // And to the edit again ("three" and "four" leave with the first version); one on show changes nothing.
    await show(chat.id, edit?.id ?? '');
    expect(words(await page(chat.id))).toEqual(['one', 'said: one', 'two, edited', 'said: two, edited']);
    expect((await show(chat.id, edit?.id ?? '')).continues).toBeNull();
    await show(chat.id, original);
    expect(words(await page(chat.id)).slice(-2)).toEqual(['four', 'said: four']);
  });
});
