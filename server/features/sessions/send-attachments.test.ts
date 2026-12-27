/**
 * Files attached to a session's message (one chat, step 14a: `SendCodeMessageRequest.attachmentIds`), in local mode on
 * SQLite through the real routes with a scripted model:
 *
 *  1. a projectless chat's reply reads a text file's words inline, and the transcript shows the person's words alone
 *     with the file as an `attachment` part (the page and the message whole alike);
 *  2. a project session's reply finds the file in its folder (`attachments/…`), as a Chat-tab chat in a project does;
 *  3. an upload that does not exist is refused (404) before any reply starts;
 *  4. deleting the session keeps the files while it is in the Trash and lets them go at the purge (references dropped).
 *
 * Fails on main before 14a: the request's `attachmentIds` were dropped, so neither the model nor the transcript saw a file.
 */
import type { ModelEvent, ModelPort, ModelRequest } from '@cuckcode/agent-runtime';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import type { Attachment, CodeSession, CursorPage, Message } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_MODULES } from '../index.ts';
import { uploadsDb } from '../uploads/repo.ts';
import { setSessionHosting } from './hosting.ts';
import { purgeDueSessions } from './purge.ts';
import { TURN_OWNER } from './turn-attachments.ts';

const TOKEN = randomBytes(24).toString('hex');
const DAY_MS = 24 * 60 * 60_000;
const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

describe('files attached to a session message (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  const requests: ModelRequest[] = [];
  const model: ModelPort = {
    async *stream(request) {
      requests.push(request);
      await Promise.resolve();
      const event: ModelEvent = { type: 'text.delta', text: 'Read it.' };
      yield event;
      yield { type: 'done', stopReason: 'end_turn', modelId: 'scripted', tier: 'standard', usage, hops: [] };
    },
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-send-attachments-'));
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
  async function upload(text: string, name: string): Promise<Attachment> {
    const bytes = Buffer.from(text);
    const started = await call<{ uploadId: string }>('POST', '/v1/uploads', {
      name,
      mimeType: 'text/plain',
      sizeBytes: bytes.length,
    });
    const put = await t.request('PUT', `/v1/uploads/${started.uploadId}/chunks/0`, {
      token: TOKEN,
      body: bytes,
      headers: { 'content-type': 'application/octet-stream' },
    });
    expect(put.statusCode, put.body).toBe(204);
    return call<Attachment>('POST', `/v1/uploads/${started.uploadId}/complete`);
  }
  const send = (sessionId: string, content: string, attachmentIds: readonly string[]) =>
    t.request('POST', `/v1/code/sessions/${sessionId}/messages`, {
      token: TOKEN,
      body: { clientMessageId: randomUUID(), assistantClientMessageId: randomUUID(), content, attachmentIds },
    });
  const asked = (request: ModelRequest | undefined): string =>
    (request?.messages.at(-1)?.content ?? []).map((part) => (part.type === 'text' ? part.text : '')).join('\n');
  const pageOf = async (sessionId: string) =>
    (await call<CursorPage<Message>>('GET', `/v1/code/sessions/${sessionId}/messages?limit=20`)).data;
  const filesOf = (message: Message | undefined) =>
    (message?.parts ?? []).flatMap((part) => (part.type === 'attachment' ? [part.attachment.name] : []));

  let chat: CodeSession;

  it('a projectless chat reads the words inline; the transcript shows the words alone and the file as a part', async () => {
    chat = await call<CodeSession>('POST', '/v1/code/chats', { title: 'Notes' });
    const notes = await upload('the quarterly notes', 'notes.txt');
    requests.length = 0;
    const sent = await send(chat.id, 'summarise this', [notes.id]);
    expect(sent.statusCode, sent.body).toBe(200);
    expect(sent.body).not.toContain('message.error');
    expect(asked(requests[0])).toContain('the quarterly notes');
    const words = (await pageOf(chat.id)).find((message) => message.role === 'user');
    expect(words?.content).toBe('summarise this');
    expect(filesOf(words)).toEqual(['notes.txt']);
    const whole = await call<Message>('GET', `/v1/code/sessions/${chat.id}/messages/${words?.id ?? ''}`);
    expect(whole.content).toBe('summarise this');
    expect(filesOf(whole)).toEqual(['notes.txt']);
  });

  it('a project session finds the file in its folder', async () => {
    const project = await call<{ id: string }>('POST', '/v1/code/projects', {
      name: 'Filed',
      source: { kind: 'empty' },
    });
    const session = await call<CodeSession>('POST', `/v1/code/projects/${project.id}/sessions`, {
      toolHost: 'server',
      permissionMode: 'ask',
    });
    const spec = await upload('spec words', 'spec.txt');
    requests.length = 0;
    const sent = await send(session.id, 'read the spec', [spec.id]);
    expect(sent.statusCode, sent.body).toBe(200);
    const text = asked(requests[0]);
    const relative = /attachments\/[^\s]+spec\.txt/.exec(text)?.[0];
    expect(relative, text).toBeDefined();
    const copied = (await readdir(root, { recursive: true })).find((entry) => entry.endsWith(relative ?? '?'));
    expect(copied, 'the file is in the project folder').toBeDefined();
    expect(await readFile(path.join(root, copied ?? ''), 'utf8')).toBe('spec words');
    expect(filesOf((await pageOf(session.id)).find((message) => message.role === 'user'))).toEqual(['spec.txt']);
  });

  it('refuses an upload that does not exist, before any reply starts', async () => {
    requests.length = 0;
    const refused = await send(chat.id, 'and this one', [randomUUID()]);
    expect(refused.statusCode).toBe(404);
    expect(requests).toHaveLength(0);
  });

  it('deleting the session keeps its files in the Trash and lets them go at the purge', async () => {
    const refs = () =>
      uploadsDb(t.handle.db)
        .selectFrom('attachment_refs')
        .select('owner_id')
        .where('owner_kind', '=', TURN_OWNER)
        .execute();
    const before = (await refs()).length;
    expect(before).toBeGreaterThan(0);
    await call('DELETE', `/v1/code/sessions/${chat.id}`, undefined, 204);
    // Delete moves the session to the 30-day Trash: its files stay (it can be restored) until the purge.
    expect((await refs()).length).toBe(before);
    t.advance(29 * DAY_MS);
    await purgeDueSessions(t.built.services);
    expect((await refs()).length).toBe(before);
    t.advance(2 * DAY_MS);
    expect(await purgeDueSessions(t.built.services)).toBeGreaterThanOrEqual(1);
    expect((await refs()).length).toBe(before - 1);
  });
});
