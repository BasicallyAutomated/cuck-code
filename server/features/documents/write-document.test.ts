/**
 * "Make it shorter" on the engine (issue engine-documents-assistants): a chat's reply writes the document open beside
 * it with `write_document` (./tools.ts), in local mode on SQLite through the real routes with a scripted model. The
 * document gets the assistant's version (with what it did), and the reply carries the `document` card the canvas opens,
 * live and once read back. A draft with no document named writes a new one. Another person's document is never written.
 *
 * Failed before: no chat's agent had a `write_document` tool (the engine had no documents), so the model's call was
 * refused as unknown and the document stayed as it was.
 */
import type { ModelEvent, ModelPort, ModelRequest } from '@cuckcode/agent-runtime';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import type {
  CodeSession,
  CursorPage,
  DocumentVersionList,
  MarkdownDocument,
  Message,
} from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_MODULES } from '../index.ts';
import { setSessionHosting } from '../sessions/hosting.ts';
import { serverToolSets } from '../tools/index.ts';

const TOKEN = randomBytes(24).toString('hex');
const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const SHORTER = '# Launch\n\nShip Friday.';

describe('write_document: a reply writes the canvas document (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  /** What the scripted model calls first (then it answers in words). */
  let call: Record<string, unknown> = {};
  const requests: ModelRequest[] = [];
  const done = (stopReason: 'tool_use' | 'end_turn'): ModelEvent => ({
    type: 'done',
    stopReason,
    modelId: 'scripted',
    tier: 'standard',
    usage,
    hops: [],
  });
  const model: ModelPort = {
    async *stream(request) {
      requests.push(request);
      await Promise.resolve();
      const answered = request.messages.some((m) => m.content.some((part) => part.type === 'tool_result'));
      if (!answered) {
        yield { type: 'tool_use', id: `w-${randomUUID()}`, name: 'write_document', input: call };
        yield done('tool_use');
      } else {
        yield { type: 'text.delta', text: 'Done.' };
        yield done('end_turn');
      }
    },
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-write-document-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root, CUCK_QUALITY_ARM: 'tierA' }, LOCAL_MODULES);
    setSessionHosting(t.built.services, {
      model: () => model,
      toolHost: () => Promise.resolve({ host: createMemoryToolHost({ files: {} }), dispose: () => Promise.resolve() }),
      // The app's own server tool sets, as its real hosting passes them (../sessions/hosting.ts › serverHosting).
      toolSets: (principal) => serverToolSets(t.built.services, principal),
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
  const replyParts = async (sessionId: string) =>
    (await api<CursorPage<Message>>('GET', `/v1/code/sessions/${sessionId}/messages?limit=20`)).data
      .filter((message) => message.role === 'assistant')
      .flatMap((message) => message.parts ?? []);

  it('"make it shorter" saves the assistant’s version and the reply carries its card', async () => {
    const doc = await api<MarkdownDocument>('POST', '/v1/documents', {
      title: 'Launch plan',
      body: '# Launch\n\nShip on Friday, after the beta review, once QA signs off.',
    });
    const chat = await api<CodeSession>('POST', '/v1/code/chats', { title: 'Plan' });
    call = { documentId: doc.id, body: SHORTER, summary: 'Shortened to one line' };
    requests.length = 0;
    const sent = await send(chat.id, 'make it shorter', doc.id);
    expect(sent.statusCode, sent.body).toBe(200);
    // The tool was offered to the projectless chat, and the card went out live.
    expect(requests[0]?.tools.map((tool) => tool.name)).toContain('write_document');
    expect(sent.body).toContain('"type":"document"');

    const now = await api<MarkdownDocument>('GET', `/v1/documents/${doc.id}`);
    expect(now).toMatchObject({ title: 'Launch plan', body: SHORTER, version: 2 });
    const versions = await api<DocumentVersionList>('GET', `/v1/documents/${doc.id}/versions`);
    expect(versions.items.at(-1)).toMatchObject({
      version: 2,
      author: 'assistant',
      action: 'edited',
      summary: 'Shortened to one line',
    });
    expect(await replyParts(chat.id)).toContainEqual(
      expect.objectContaining({ type: 'document', documentId: doc.id, action: 'edited', version: 2 }),
    );
  });

  it('a draft with no document named writes a new one', async () => {
    const chat = await api<CodeSession>('POST', '/v1/code/chats', { title: 'Draft' });
    call = { title: 'Welcome letter', body: 'Dear team,\n\nWelcome.', summary: 'A short welcome letter' };
    const sent = await send(chat.id, 'draft a welcome letter');
    expect(sent.statusCode, sent.body).toBe(200);
    const card = (await replyParts(chat.id)).find((part) => part.type === 'document');
    expect(card).toMatchObject({ type: 'document', action: 'created', title: 'Welcome letter', version: 1 });
    const id = card?.type === 'document' ? card.documentId : '';
    expect(await api<MarkdownDocument>('GET', `/v1/documents/${id}`)).toMatchObject({ body: 'Dear team,\n\nWelcome.' });
  });

  it('a document that is not the person’s is never written: the call answers as not found', async () => {
    const chat = await api<CodeSession>('POST', '/v1/code/chats', { title: 'Other' });
    const missing = randomUUID();
    call = { documentId: missing, body: 'x', summary: 'x' };
    requests.length = 0;
    const sent = await send(chat.id, 'make it shorter', missing);
    expect(sent.statusCode, sent.body).toBe(200);
    expect((await replyParts(chat.id)).some((part) => part.type === 'document')).toBe(false);
    const result = requests[1]?.messages.flatMap((m) => m.content).find((part) => part.type === 'tool_result');
    expect(JSON.stringify(result)).toContain('No such document');
  });
});
