/**
 * A Chat-tab chat's settings on its session (one chat, step 14b; ./turn-context.ts), through the real routes with a
 * scripted model, local SQLite:
 *
 *  1. a chat's session recalls the person's memory by default; with `useMemory: false` (updateCodeSession) its next
 *     reply gets no note, and a temporary chat gets none from its start;
 *  2. the knowledge bases set on the session open each reply with their passages; an unknown base is refused (400);
 *  3. the session's own read, its update and the chat's start carry the settings (assistant kept as it was).
 *
 * Fails on main before 14b: the settings were dropped (no column), so memory stayed on and no passage came.
 */
import type { ModelEvent, ModelPort, ModelRequest } from '@cuckcode/agent-runtime';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import type { CodeSession, KnowledgeBaseDetails } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { uploadsDb } from '../uploads/repo.ts';
import { setSessionHosting } from './hosting.ts';

const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

describe('a chat’s settings on its session (local mode)', () => {
  let t: TestServer;
  const seen: string[] = [];
  const model: ModelPort = {
    async *stream(request: ModelRequest) {
      // What the model is told: the system prompt and the turn's own message (memories and recall ride there).
      const last = request.messages.at(-1);
      const turnText = (last?.role === 'user' ? last.content : [])
        .flatMap((part) => (part.type === 'text' ? [part.text] : []))
        .join('\n\n');
      seen.push(`${request.system}\n\n${turnText}`);
      await Promise.resolve();
      const event: ModelEvent = { type: 'text.delta', text: 'Noted.' };
      yield event;
      yield { type: 'done', stopReason: 'end_turn', modelId: 'scripted', tier: 'standard', usage, hops: [] };
    },
  };
  beforeAll(async () => {
    t = await testServer({ LLM_FAKE_DELAY_MS: '1', CUCK_QUALITY_ARM: 'tierA' });
    setSessionHosting(t.built.services, {
      model: () => model,
      toolHost: () => Promise.resolve({ host: createMemoryToolHost({ files: {} }), dispose: () => Promise.resolve() }),
    });
  });
  afterAll(async () => {
    setSessionHosting(t.built.services, null);
    await t.close();
  });
  beforeEach(() => {
    seen.length = 0;
  });

  async function call<T>(method: string, url: string, body?: Record<string, unknown>, status = 200): Promise<T> {
    const response = await t.request(method, url, body === undefined ? {} : { body });
    expect(response.statusCode, `${method} ${url}: ${response.body}`).toBe(status);
    return response.json<T>();
  }
  /** What the model was told for one reply to `content` in session `sessionId`. */
  async function toldFor(sessionId: string, content: string): Promise<string> {
    const response = await t.request('POST', `/v1/code/sessions/${sessionId}/messages`, {
      body: { clientMessageId: randomUUID(), assistantClientMessageId: randomUUID(), content },
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.body).not.toContain('message.error');
    return seen.join('\n');
  }

  it('recalls memory by default, none once memory is off, and none in a temporary chat', async () => {
    await call('POST', '/v1/memory/items', {
      text: 'The staging database is called marigold-staging',
      kind: 'fact',
      scope: 'person',
    });
    const chat = await call<CodeSession>('POST', '/v1/code/chats', { assistantId: 'helper-1' });
    expect(chat).toMatchObject({ assistantId: 'helper-1', useMemory: true, temporary: false, knowledgeBaseIds: [] });
    expect(await toldFor(chat.id, 'Which staging database do we use?')).toContain('marigold-staging');

    const off = await call<CodeSession>('PATCH', `/v1/code/sessions/${chat.id}`, { useMemory: false });
    expect(off.useMemory).toBe(false);
    expect((await call<CodeSession>('GET', `/v1/code/sessions/${chat.id}`)).useMemory).toBe(false);
    seen.length = 0;
    expect(await toldFor(chat.id, 'Which staging database do we use?')).not.toContain('marigold-staging');

    const temporary = await call<CodeSession>('POST', '/v1/code/chats', { temporary: true });
    expect(temporary.temporary).toBe(true);
    seen.length = 0;
    expect(await toldFor(temporary.id, 'Which staging database do we use?')).not.toContain('marigold-staging');
  });

  it('opens each reply with the passages of the session’s knowledge bases; an unknown one is refused', async () => {
    const base = await call<KnowledgeBaseDetails>('POST', '/v1/knowledge-bases', {
      name: 'Runbooks',
      description: 'How we operate',
    });
    const id = randomUUID();
    const text = new TextEncoder().encode(
      '# Rotating keys\n\nThe signing key rotates every ninety days. To rotate it, run the tangerine-rotate script on ' +
        'the vault host and restart the gateway.',
    );
    await t.built.services.storage.put(`uploads/${id}`, text, 'text/markdown');
    const now = new Date();
    await uploadsDb(t.handle.db)
      .insertInto('attachments')
      .values({
        id,
        org_id: LOCAL_ORG_ID,
        user_id: LOCAL_USER_ID,
        name: 'runbook.md',
        mime_type: 'text/markdown',
        size_bytes: text.length,
        status: 'complete',
        storage_key: `uploads/${id}`,
        multipart_id: null,
        next_index: 1,
        received_bytes: text.length,
        parts: '[]',
        conversation_id: null,
        width: null,
        height: null,
        created_at: now,
        expires_at: new Date(now.getTime() + 86_400_000),
        completed_at: now,
      })
      .execute();
    await call('POST', `/v1/knowledge-bases/${base.id}/documents`, { attachmentId: id });

    const chat = await call<CodeSession>('POST', '/v1/code/chats', {});
    expect(await toldFor(chat.id, 'How do I rotate the signing key?')).not.toContain('tangerine-rotate');
    const on = await call<CodeSession>('PATCH', `/v1/code/sessions/${chat.id}`, { knowledgeBaseIds: [base.id] });
    expect(on.knowledgeBaseIds).toEqual([base.id]);
    seen.length = 0;
    expect(await toldFor(chat.id, 'How do I rotate the signing key?')).toContain('tangerine-rotate');
    await call('PATCH', `/v1/code/sessions/${chat.id}`, { knowledgeBaseIds: [randomUUID()] }, 400);
  });
});
