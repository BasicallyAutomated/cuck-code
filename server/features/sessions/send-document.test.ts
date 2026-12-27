/**
 * The document in front of the person, named with a session's message (one chat 17d: the Chat tab's canvas "make it
 * shorter" on the one chat; `SendCodeMessageRequest.context.documentId`), in local mode on SQLite through the real
 * routes with a scripted model: the reply's turn reads the reference (the model is told which document "it" is), and
 * the transcript shows the person's words alone. A message naming none says nothing of a document.
 *
 * Fails on main before 17d: the request's context was dropped (the schema had no `documentId`), so the turn never knew
 * which document the person meant.
 */
import type { ModelEvent, ModelPort, ModelRequest } from '@cuckcode/agent-runtime';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import type { CodeSession, CursorPage, MarkdownDocument, Message } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_MODULES } from '../index.ts';
import { setSessionHosting } from './hosting.ts';

const TOKEN = randomBytes(24).toString('hex');
const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const DOCUMENT_ID = '0193f0a0-1111-7000-8000-00000000d0c1';

describe('the document a session message names (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  const requests: ModelRequest[] = [];
  const model: ModelPort = {
    async *stream(request) {
      requests.push(request);
      await Promise.resolve();
      const event: ModelEvent = { type: 'text.delta', text: 'Shorter now.' };
      yield event;
      yield { type: 'done', stopReason: 'end_turn', modelId: 'scripted', tier: 'standard', usage, hops: [] };
    },
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-send-document-'));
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

  async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    expect(response.statusCode, `${method} ${url}: ${response.body}`).toBe(200);
    return response.json<T>();
  }
  const send = (sessionId: string, content: string, documentId?: string) =>
    t.request('POST', `/v1/code/sessions/${sessionId}/messages`, {
      token: TOKEN,
      body: {
        clientMessageId: randomUUID(),
        assistantClientMessageId: randomUUID(),
        content,
        ...(documentId === undefined ? {} : { context: { documentId } }),
      },
    });
  const asked = (request: ModelRequest | undefined): string =>
    (request?.messages.at(-1)?.content ?? []).map((part) => (part.type === 'text' ? part.text : '')).join('\n');

  it('the turn reads which document the person has open; the transcript shows their words alone', async () => {
    const chat = await call<CodeSession>('POST', '/v1/code/chats', { title: 'Launch plan' });
    requests.length = 0;
    const sent = await send(chat.id, 'make it shorter', DOCUMENT_ID);
    expect(sent.statusCode, sent.body).toBe(200);
    expect(sent.body).not.toContain('message.error');
    const text = asked(requests[0]);
    expect(text).toContain('make it shorter');
    expect(text).toContain(DOCUMENT_ID);
    const page = (await call<CursorPage<Message>>('GET', `/v1/code/sessions/${chat.id}/messages?limit=20`)).data;
    expect(page.find((message) => message.role === 'user')?.content).toBe('make it shorter');
  });

  // engine-documents-assistants: failed before, the turn read the id alone (no text to shorten).
  it('the turn reads the open document itself: its title, version and text', async () => {
    const doc = await call<MarkdownDocument>('POST', '/v1/documents', {
      title: 'Launch plan',
      body: '# Launch\n\nShip on Friday, after the beta review.',
    });
    const chat = await call<CodeSession>('POST', '/v1/code/chats', { title: 'Plan' });
    requests.length = 0;
    const sent = await send(chat.id, 'make it shorter', doc.id);
    expect(sent.statusCode, sent.body).toBe(200);
    const text = asked(requests[0]);
    expect(text).toContain(doc.id);
    expect(text).toContain('Title: Launch plan (version 1)');
    expect(text).toContain('Ship on Friday, after the beta review.');
    // The transcript still shows the person's words alone.
    const page = (await call<CursorPage<Message>>('GET', `/v1/code/sessions/${chat.id}/messages?limit=20`)).data;
    expect(page.find((message) => message.role === 'user')?.content).toBe('make it shorter');
  });

  it('a document that is gone reads as gone, never its text', async () => {
    const chat = await call<CodeSession>('POST', '/v1/code/chats', { title: 'Gone' });
    requests.length = 0;
    const sent = await send(chat.id, 'make it shorter', DOCUMENT_ID);
    expect(sent.statusCode, sent.body).toBe(200);
    expect(asked(requests[0])).toContain('no longer exists');
  });

  it('a message naming no document says nothing of one', async () => {
    const chat = await call<CodeSession>('POST', '/v1/code/chats', { title: 'Plain' });
    requests.length = 0;
    const sent = await send(chat.id, 'hello');
    expect(sent.statusCode, sent.body).toBe(200);
    expect(asked(requests[0])).not.toContain('document');
  });
});
