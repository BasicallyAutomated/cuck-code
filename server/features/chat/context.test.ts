/**
 * Memory and knowledge in assistant chats (the shakeout of 2026-11-19, items 2 and 4–6: "why are things like the
 * memory and knowledge broken?"). In local mode on SQLite, through the real routes:
 *
 *  - Personalization is served and its "about you" and style reach the reply's instructions; its rules for Auto
 *    mode's reviewer are kept (capped) and reach that person's reviewer;
 *  - a chat's context (Use memory, Knowledge bases) is served and saved;
 *  - a person's note reaches the reply's instructions, and does not when the chat or the account turns memory off,
 *    or the chat is temporary (the negative controls);
 *  - a knowledge base indexes a text document, refuses a binary one by name, and its passages reach the reply when
 *    the chat has it on, and not when it is off.
 *
 * The vendor is a stand-in that records the instructions it was given (`chatBillingSeam.providerFor`).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type {
  Conversation,
  ConversationContext,
  KnowledgeBaseDetails,
  Personalization,
} from '../../../src/api/contract/index.ts';
import type { ModelRequest } from '../../core/llm/types.ts';
import { fakeProvider } from '../../core/llm/providers/fake.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { ENV_ACCOUNT_IDS } from '../accounts/env-accounts.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { uploadsDb } from '../uploads/repo.ts';
import { personReviewerGuidance } from '../sessions/hosting.ts';
import { chatBillingSeam } from './billing.ts';

describe('memory, personalization and knowledge in assistant chats (local mode)', () => {
  let t: TestServer;
  const seen: (string | undefined)[] = [];
  beforeAll(async () => {
    t = await testServer({ LLM_FAKE_DELAY_MS: '1', ANTHROPIC_API_KEY: 'sk-ant-context-test' });
    const echo = fakeProvider({ delayMs: 1 });
    chatBillingSeam.providerFor = () => ({
      id: 'fake',
      stream: (request: ModelRequest) => {
        // What the model is told: the system prompt, and the turn's own message (memories and recall ride there, so the
        // system prompt stays one cached prefix: packages/agent-runtime/src/loop/context.ts).
        const last = request.messages.at(-1);
        const turnText = (last?.role === 'user' ? last.content : [])
          .flatMap((part) => (part.type === 'text' ? [part.text] : []))
          .join('\n\n');
        seen.push([request.system ?? '', turnText].join('\n\n'));
        return echo.stream({ ...request, model: 'echo' });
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
  beforeEach(() => {
    seen.length = 0;
  });

  const call = async <T>(method: string, url: string, body?: Record<string, unknown>): Promise<T> => {
    const response = await t.request(method, url, body === undefined ? {} : { body });
    expect(response.statusCode, `${method} ${url}: ${response.body}`).toBe(200);
    return response.json<T>();
  };
  const chat = (body: Record<string, unknown> = {}) => call<Conversation>('POST', '/v1/conversations', body);
  /** The instructions the vendor got for one reply to `content`. */
  const instructionsFor = async (conversationId: string, content: string): Promise<string> => {
    const response = await t.request('POST', `/v1/conversations/${conversationId}/messages`, {
      body: { clientMessageId: randomUUID(), assistantClientMessageId: randomUUID(), content },
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.body).toContain('message.completed');
    return seen.at(-1) ?? '';
  };

  it('serves Personalization, and its words reach every reply', async () => {
    const before = await call<Personalization>('GET', '/v1/personalization');
    expect(before).toMatchObject({ aboutYou: '', responseStyle: '', useMemory: true });
    const after = await call<Personalization>('PATCH', '/v1/personalization', {
      aboutYou: 'I maintain a Rust parser called quillfeather.',
      responseStyle: 'Answer in one short paragraph.',
    });
    expect(after.aboutYou).toContain('quillfeather');
    const conversation = await chat();
    const system = await instructionsFor(conversation.id, 'Hello');
    expect(system).toContain('quillfeather');
    expect(system).toContain('one short paragraph');
    await call('PATCH', '/v1/personalization', { aboutYou: '', responseStyle: '' });
  });

  it('keeps the person’s rules for Auto mode’s reviewer, capped, and hands them to their reviewer', async () => {
    const principal = { userId: LOCAL_USER_ID } as Parameters<typeof personReviewerGuidance>[1];
    const guidance = () =>
      personReviewerGuidance(t.built.services, principal)?.({} as never, new AbortController().signal);
    expect(await guidance()).toEqual([]);
    const saved = await call<Personalization>('PATCH', '/v1/personalization', {
      reviewerRules: 'Read-only commands on my machines are always fine.',
    });
    expect(saved.reviewerRules).toBe('Read-only commands on my machines are always fine.');
    expect(await guidance()).toEqual([
      {
        label: expect.stringContaining('own rules') as string,
        text: 'Read-only commands on my machines are always fine.',
      },
    ]);
    const tooLong = await t.request('PATCH', '/v1/personalization', { body: { reviewerRules: 'x'.repeat(2001) } });
    expect(tooLong.statusCode).toBe(400);
    await call('PATCH', '/v1/personalization', { reviewerRules: '' });
  });

  it('recalls a note in a chat, and never when the chat, the account or a temporary chat says no', async () => {
    await call('POST', '/v1/memory/items', {
      text: 'The staging database is called marigold-staging',
      kind: 'fact',
      scope: 'person',
    });
    const conversation = await chat();
    const context = await call<ConversationContext>('GET', `/v1/conversations/${conversation.id}/context`);
    expect(context).toMatchObject({ useMemory: true, memoryAvailable: true, connectors: [] });
    expect(await instructionsFor(conversation.id, 'Which staging database do we use?')).toContain('marigold-staging');

    // The chat turns memory off: saved, and the next reply gets no note.
    const off = await call<ConversationContext>('PATCH', `/v1/conversations/${conversation.id}/context`, {
      useMemory: false,
    });
    expect(off.useMemory).toBe(false);
    expect(await instructionsFor(conversation.id, 'Which staging database do we use?')).not.toContain(
      'marigold-staging',
    );

    // The account turns it off: every chat, and the context says memory is not available.
    await call('PATCH', '/v1/personalization', { useMemory: false });
    const other = await chat();
    const unavailable = await call<ConversationContext>('GET', `/v1/conversations/${other.id}/context`);
    expect(unavailable.memoryAvailable).toBe(false);
    expect(await instructionsFor(other.id, 'Which staging database do we use?')).not.toContain('marigold-staging');
    await call('PATCH', '/v1/personalization', { useMemory: true });

    const temporary = await chat({ temporary: true });
    expect(await instructionsFor(temporary.id, 'Which staging database do we use?')).not.toContain('marigold-staging');
  });

  /** An upload as the uploads module leaves it when complete. */
  const upload = async (name: string, mimeType: string, bytes: Uint8Array): Promise<string> => {
    const id = randomUUID();
    const key = `uploads/${id}`;
    await t.built.services.storage.put(key, bytes, mimeType);
    const now = new Date();
    await uploadsDb(t.handle.db)
      .insertInto('attachments')
      .values({
        id,
        org_id: LOCAL_ORG_ID,
        user_id: LOCAL_USER_ID,
        name,
        mime_type: mimeType,
        size_bytes: bytes.length,
        status: 'complete',
        storage_key: key,
        multipart_id: null,
        next_index: 1,
        received_bytes: bytes.length,
        parts: '[]',
        conversation_id: null,
        width: null,
        height: null,
        created_at: now,
        expires_at: new Date(now.getTime() + 86_400_000),
        completed_at: now,
      })
      .execute();
    return id;
  };

  it('indexes a text document, refuses a binary one by name, and a chat with the base on reads its passages', async () => {
    const base = await call<KnowledgeBaseDetails>('POST', '/v1/knowledge-bases', {
      name: 'Runbooks',
      description: 'How we operate',
    });
    const text = new TextEncoder().encode(
      '# Rotating keys\n\nThe signing key rotates every ninety days. To rotate it, run the tangerine-rotate script on ' +
        'the vault host and restart the gateway.\n\n# Backups\n\nBackups run nightly at 02:00.',
    );
    const added = await call<KnowledgeBaseDetails>('POST', `/v1/knowledge-bases/${base.id}/documents`, {
      attachmentId: await upload('runbook.md', 'text/markdown', text),
    });
    expect(added.documents[0]).toMatchObject({ name: 'runbook.md', status: 'ready', progress: 1 });
    expect(added.readyCount).toBe(1);

    const pdf = await call<KnowledgeBaseDetails>('POST', `/v1/knowledge-bases/${base.id}/documents`, {
      attachmentId: await upload('scan.pdf', 'application/pdf', new Uint8Array([0x25, 0x50, 0x44, 0x46, 0, 1, 2])),
    });
    expect(pdf.documents.find((d) => d.name === 'scan.pdf')).toMatchObject({ status: 'failed' });
    expect(pdf.documents.find((d) => d.name === 'scan.pdf')?.error?.message).toMatch(/text documents/);

    const list = await call<{ knowledgeBases: { id: string; readyCount: number }[] }>('GET', '/v1/knowledge-bases');
    expect(list.knowledgeBases.find((kb) => kb.id === base.id)?.readyCount).toBe(1);

    const conversation = await chat();
    expect(await instructionsFor(conversation.id, 'How do I rotate the signing key?')).not.toContain(
      'tangerine-rotate',
    );
    const on = await call<ConversationContext>('PATCH', `/v1/conversations/${conversation.id}/context`, {
      knowledgeBaseIds: [base.id],
    });
    expect(on.knowledgeBases).toEqual([{ id: base.id, name: 'Runbooks', enabled: true, available: true }]);
    const system = await instructionsFor(conversation.id, 'How do I rotate the signing key?');
    expect(system).toContain('tangerine-rotate');
    expect(system).toContain('[runbook.md]');

    // A chat not created yet sees the same bases and memory, with nothing on but memory, and no memory when temporary.
    const fresh = await call<Omit<ConversationContext, 'conversationId'>>('GET', '/v1/new-conversation-context');
    const { agent, ...rest } = fresh;
    expect(rest).toEqual({
      useMemory: true,
      memoryAvailable: true,
      connectors: [],
      knowledgeBases: [{ id: base.id, name: 'Runbooks', enabled: false, available: true }],
    });
    // Its agent: no session before the first reply, Ask first, and the Code session's tools without a folder's: a new
    // assistant chat is projectless by design (no folder to run commands in), the machines' tools stay.
    expect(agent).toMatchObject({ sessionId: null, permissionMode: 'ask' });
    expect(agent?.modes).toContain('ask');
    const toolNames = agent?.tools.map((tool) => tool.name) ?? [];
    expect(toolNames).toEqual(expect.arrayContaining(['list_machines']));
    expect(toolNames).not.toContain('run_command');
    const temporary = await call<{ memoryAvailable: boolean }>('GET', '/v1/new-conversation-context?temporary=true');
    expect(temporary.memoryAvailable).toBe(false);

    const unknown = await t.request('PATCH', `/v1/conversations/${conversation.id}/context`, {
      body: { knowledgeBaseIds: [randomUUID()] },
    });
    expect(unknown.statusCode).toBe(400);

    await call('DELETE', `/v1/knowledge-bases/${base.id}`);
    expect((await t.request('GET', `/v1/knowledge-bases/${base.id}`)).statusCode).toBe(404);
  });
});
