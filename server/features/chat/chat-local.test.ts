/**
 * Assistant chats in LOCAL mode (SQLite, LOCAL_MODULES, the one person; L.5), with the fake model: the same flows as
 * ./chat.test.ts runs on the old hosted database. On SQLite the content is searched with a prefix LIKE (no tsvector); attachments
 * go through the uploads module (L.7), and a chat without it in the app refuses one.
 *
 * A reply is paid through the AI accounts (./billing.ts): the environment's key is the app default pool's account, and
 * the vendor behind it is the fake echo model (`chatBillingSeam.providerFor`), so nothing leaves the process.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Conversation, CursorPage, Message, StreamEvent } from '../../../src/api/contract/index.ts';
import { streamEventSchema } from '../../../src/api/worker/http/chat.ts';
import { enqueue } from '../../core/jobs/queue.ts';
import { fakeProvider } from '../../core/llm/providers/fake.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { ENV_ACCOUNT_IDS } from '../accounts/env-accounts.ts';
import { LOCAL_USER_ID } from '../auth/local.ts';
import { chatBillingSeam } from './billing.ts';
import { chatDb } from './repo.ts';
import { RECOVER_JOB, STREAM_STALE_MS } from './stream.ts';

const eventsOf = (body: string): StreamEvent[] =>
  body
    .split('\n\n')
    .map((block) =>
      block
        .split('\n')
        .filter((line) => line.startsWith('data: '))
        .map((line) => line.slice(6))
        .join('\n'),
    )
    .filter((data) => data !== '')
    .map((data) => streamEventSchema.parse(JSON.parse(data)));

describe('chat (local mode, sqlite)', () => {
  let t: TestServer;
  beforeAll(async () => {
    t = await testServer({ LLM_FAKE_DELAY_MS: '1', ANTHROPIC_API_KEY: 'sk-ant-chat-local-test' });
    const echo = fakeProvider({ delayMs: 1 });
    chatBillingSeam.providerFor = () => ({
      id: 'fake',
      stream: (request) => echo.stream({ ...request, model: 'echo' }),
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

  const create = async (body: Record<string, unknown> = {}) => {
    const response = await t.request('POST', '/v1/conversations', { body });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<Conversation>();
  };
  const send = (conversationId: string, content: string, extra: Record<string, unknown> = {}) =>
    t.request('POST', `/v1/conversations/${conversationId}/messages`, {
      body: { clientMessageId: randomUUID(), assistantClientMessageId: randomUUID(), content, ...extra },
    });
  const messages = async (conversationId: string, query = 'limit=50') =>
    (await t.request('GET', `/v1/conversations/${conversationId}/messages?${query}`)).json<CursorPage<Message>>();

  it('streams a reply and stores it; regenerates, edits and switches versions', async () => {
    const conversation = await create();
    const response = await send(conversation.id, 'Hello there, assistant');
    const events = eventsOf(response.body);
    expect(events.at(-1)?.type).toBe('message.completed');
    expect((await messages(conversation.id)).data.map((m) => m.content)).toEqual([
      'Hello there, assistant',
      'Echo: Hello there, assistant',
    ]);
    const after = (await t.request('GET', `/v1/conversations/${conversation.id}`)).json<Conversation>();
    expect(after).toMatchObject({ title: 'Hello there, assistant', messageCount: 2 });

    const [question, reply] = (await messages(conversation.id)).data;
    if (question === undefined || reply === undefined) throw new Error('no messages');
    const regenerated = eventsOf(
      (
        await t.request('POST', `/v1/conversations/${conversation.id}/messages/${reply.id}/regenerate`, {
          body: { assistantClientMessageId: randomUUID() },
        })
      ).body,
    ).at(-1);
    if (regenerated?.type !== 'message.completed') throw new Error('regenerate did not complete');
    expect(regenerated.message.versions?.ids).toEqual([reply.id, regenerated.message.id]);
    await t.request('POST', `/v1/conversations/${conversation.id}/messages/${question.id}/edit`, {
      body: { clientMessageId: randomUUID(), assistantClientMessageId: randomUUID(), content: 'second question' },
    });
    expect((await messages(conversation.id)).data.map((m) => m.content)).toEqual([
      'second question',
      'Echo: second question',
    ]);
    // Back to the first question: its regenerated reply returns with it (the recursive branch walk on SQLite).
    const selected = await t.request('POST', `/v1/conversations/${conversation.id}/messages/${question.id}/select`);
    expect(selected.statusCode).toBe(200);
    expect((await messages(conversation.id)).data.map((m) => m.id)).toEqual([question.id, regenerated.message.id]);
  });

  it('ends a reply a lost runner left streaming, at the next send and by the sweep', async () => {
    const conversation = await create();
    await send(conversation.id, 'first');
    const db = chatDb(t.handle.db);
    const replyOf = async () => (await messages(conversation.id)).data.filter((m) => m.role === 'assistant').at(-1);
    const orphan = (id: string, cancelRequested = false) =>
      db
        .updateTable('chat_messages')
        .set({ status: 'streaming', error: null, cancel_requested: cancelRequested, stream_seen_at: t.now() })
        .where('id', '=', id)
        .execute();
    const first = await replyOf();
    await orphan(first?.id ?? '');
    t.advance(STREAM_STALE_MS + 1000);
    expect(eventsOf((await send(conversation.id, 'second')).body).at(-1)?.type).toBe('message.completed');
    expect((await messages(conversation.id)).data.find((m) => m.id === first?.id)).toMatchObject({
      status: 'error',
      error: { code: 'stream_interrupted' },
    });
    const second = await replyOf();
    await orphan(second?.id ?? '', true);
    t.advance(STREAM_STALE_MS + 1000);
    await enqueue(t.handle.db, RECOVER_JOB, {});
    await t.runJobs();
    expect((await replyOf())?.status).toBe('stopped');
  });

  it('pages, searches titles and text (prefixes), rates, renames, pins and deletes', async () => {
    const conversation = await create({ title: 'Quarterly numbers' });
    await send(conversation.id, 'the budget spreadsheet');
    await send(conversation.id, 'second turn');
    const newest = await messages(conversation.id, 'limit=2');
    expect(newest.data.map((m) => m.position)).toEqual([3, 4]);
    const older = await messages(conversation.id, `limit=2&before=${newest.prevCursor ?? ''}`);
    expect(older.data.map((m) => m.position)).toEqual([1, 2]);
    await create({ title: 'Holiday 100%' });
    const search = async (q: string) =>
      (await t.request('GET', `/v1/conversations?limit=10&q=${encodeURIComponent(q)}`))
        .json<CursorPage<{ title: string }>>()
        .data.map((item) => item.title);
    expect(await search('QUARTERLY')).toEqual(['Quarterly numbers']);
    expect(await search('budg spread')).toEqual(['Quarterly numbers']);
    expect(await search('udget')).toEqual([]);
    expect(await search('100%')).toEqual(['Holiday 100%']);
    expect(await search('nothing-like-this')).toEqual([]);

    const reply = (await messages(conversation.id)).data[1];
    const rated = await t.request('POST', `/v1/conversations/${conversation.id}/messages/${reply?.id ?? ''}/feedback`, {
      body: { value: 'up' },
    });
    expect(rated.json()).toMatchObject({ value: 'up' });
    const renamed = await t.request('PATCH', `/v1/conversations/${conversation.id}`, {
      body: { title: 'Renamed', pinned: true },
    });
    expect(renamed.json<Conversation>()).toMatchObject({ title: 'Renamed', pinned: true });
    expect((await t.request('DELETE', `/v1/conversations/${conversation.id}`)).json()).toEqual({ id: conversation.id });
    expect((await t.request('GET', `/v1/conversations/${conversation.id}`)).statusCode).toBe(404);
  });

  it('a preview stored with memory markers reads without them (one stored before the write-side strip)', async () => {
    const conversation = await create({ title: 'Canary' });
    await send(conversation.id, 'what is the canary?');
    const stored = 'Canary: periwinkle-42 [m:b0d32511-4459-4bb3-a727-09cf9928fb41] and more [m:b0d3';
    await chatDb(t.handle.db)
      .updateTable('chat_conversations')
      .set({ preview: stored })
      .where('id', '=', conversation.id)
      .execute();
    const one = (await t.request('GET', `/v1/conversations/${conversation.id}`)).json<Conversation>();
    expect(one.preview).toBe('Canary: periwinkle-42 and more');
    const listed = (await t.request('GET', '/v1/conversations?limit=100')).json<CursorPage<Conversation>>();
    expect(listed.data.find((item) => item.id === conversation.id)?.preview).toBe('Canary: periwinkle-42 and more');
    // Negative control: a preview with no marker is served exactly as stored.
    await chatDb(t.handle.db)
      .updateTable('chat_conversations')
      .set({ preview: 'plain  text [x:1]' })
      .where('id', '=', conversation.id)
      .execute();
    expect((await t.request('GET', `/v1/conversations/${conversation.id}`)).json<Conversation>().preview).toBe(
      'plain  text [x:1]',
    );
  });

  it('refuses an attachment that was never uploaded; the messenger has nobody else', async () => {
    const conversation = await create();
    const refused = await send(conversation.id, 'with a file', { attachmentIds: [randomUUID()] });
    expect(refused.statusCode).toBe(404);
    const contacts = (await t.request('GET', '/v1/contacts?limit=10')).json<CursorPage<unknown>>();
    expect(contacts.data).toEqual([]);
  });

  it('expires temporary chats, which stay out of the list', async () => {
    const conversation = await create({ temporary: true });
    await send(conversation.id, 'secret');
    const listed = (await t.request('GET', '/v1/conversations?limit=100')).json<CursorPage<{ id: string }>>();
    expect(listed.data.map((item) => item.id)).not.toContain(conversation.id);
    t.advance(2 * 86_400_000);
    await chatDb(t.handle.db)
      .updateTable('jobs')
      .set({ run_at: new Date(0) })
      .where('type', '=', 'chat.expireTemporary')
      .execute();
    await t.runJobs();
    const left = await chatDb(t.handle.db)
      .selectFrom('chat_conversations')
      .select('id')
      .where('id', '=', conversation.id)
      .execute();
    expect(left).toEqual([]);
  });
});
