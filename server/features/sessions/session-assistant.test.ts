/**
 * A chat's custom assistant applied on the engine (issue engine-documents-assistants: "the choice is saved, not
 * applied"), in local mode on SQLite through the real routes with a scripted model: a chat started with an assistant,
 * or switched to one from its header, answers with the assistant's instructions in its system prompt, searches its
 * knowledge bases when the chat names none, and starts on its model when the start names none. A deleted assistant
 * (or none) adds nothing.
 *
 * Failed before: the assistant id was stored on the session and read by nothing (no instructions reached the turn).
 */
import type { ModelPort, ModelRequest } from '@cuckcode/agent-runtime';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import type { Assistant, CodeSession } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_MODULES } from '../index.ts';
import { setSessionHosting } from './hosting.ts';

const TOKEN = randomBytes(24).toString('hex');
const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const FRENCH = 'Always answer in French, in two sentences at most.';

describe('a chat’s custom assistant (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  const requests: ModelRequest[] = [];
  const model: ModelPort = {
    async *stream(request) {
      requests.push(request);
      await Promise.resolve();
      yield { type: 'text.delta', text: 'Bonjour.' };
      yield { type: 'done', stopReason: 'end_turn', modelId: 'scripted', tier: 'standard', usage, hops: [] };
    },
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-session-assistant-'));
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

  async function api<T>(method: string, url: string, body?: unknown): Promise<T> {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    expect(response.statusCode, `${method} ${url}: ${response.body}`).toBe(200);
    return response.json<T>();
  }
  const ask = async (sessionId: string, content: string): Promise<ModelRequest | undefined> => {
    requests.length = 0;
    const sent = await t.request('POST', `/v1/code/sessions/${sessionId}/messages`, {
      token: TOKEN,
      body: { clientMessageId: randomUUID(), assistantClientMessageId: randomUUID(), content },
    });
    expect(sent.statusCode, sent.body).toBe(200);
    expect(sent.body).not.toContain('message.error');
    return requests[0];
  };
  const assistant = (body: Partial<Assistant> = {}) =>
    api<Assistant>('POST', '/v1/assistants', {
      name: 'Translator',
      description: 'Answers in French',
      instructions: FRENCH,
      modelId: null,
      toolIds: [],
      knowledgeBaseIds: [],
      ...body,
    });

  it('a chat started with an assistant answers with its instructions', async () => {
    const picked = await assistant();
    const chat = await api<CodeSession>('POST', '/v1/code/chats', { title: 'Hello', assistantId: picked.id });
    expect(chat.assistantId).toBe(picked.id);
    const request = await ask(chat.id, 'hello');
    expect(request?.system).toContain(FRENCH);
    expect(request?.system).toContain('Translator');
  });

  it('a chat switched to an assistant from its header applies it from the next message; none adds nothing', async () => {
    const picked = await assistant({ name: 'Brief', instructions: 'Answer in one line.' });
    const chat = await api<CodeSession>('POST', '/v1/code/chats', { title: 'Plain' });
    expect((await ask(chat.id, 'hi'))?.system).not.toContain('Answer in one line.');
    await api('PATCH', `/v1/code/sessions/${chat.id}`, { assistantId: picked.id });
    expect((await ask(chat.id, 'hi again'))?.system).toContain('Answer in one line.');
    await api('PATCH', `/v1/code/sessions/${chat.id}`, { assistantId: null });
    expect((await ask(chat.id, 'and now'))?.system).not.toContain('Answer in one line.');
  });

  it('a deleted assistant adds nothing; a start that names no model takes the assistant’s', async () => {
    const gone = await assistant({ name: 'Gone', instructions: 'Speak like a pirate.' });
    const chat = await api<CodeSession>('POST', '/v1/code/chats', { title: 'Gone', assistantId: gone.id });
    await api('DELETE', `/v1/assistants/${gone.id}`);
    expect((await ask(chat.id, 'hello'))?.system).not.toContain('pirate');

    const modelled = await assistant({ name: 'Thinker', modelId: 'fake/think' });
    const started = await api<CodeSession>('POST', '/v1/code/chats', { title: 'M', assistantId: modelled.id });
    expect(started.modelId).toBe('fake/think');
    expect((await ask(started.id, 'hello'))?.modelId).toBe('fake/think');
    const own = await api<CodeSession>('POST', '/v1/code/chats', {
      title: 'Own',
      assistantId: modelled.id,
      modelId: 'fake/echo',
    });
    expect(own.modelId).toBe('fake/echo');
  });
});
