/**
 * The Chat tab's conversations brought into sessions (one chat, step 14e; ./chat-import.ts), on the real server (local
 * SQLite, its routes) with a scripted model behind the chat's payer:
 *
 *  1. the dry run reports what each conversation would become and writes nothing;
 *  2. after the import a migrated chat READS THE SAME on its session: the same words in the same order as the
 *     conversation's branch on show, the person's file under their words, their thumbs on the reply; a chat from before
 *     the agent (planted rows) gets a new session, and its regenerated reply is a version (‹ 1/2 ›) that switches;
 *  3. a reply's sources (its `citation` parts) are kept on its turn: the dry run counts nothing left behind, and the
 *     reply on the session carries them (one chat 17d);
 *  4. it is rerunnable (a second run changes nothing, its sources not doubled) and the chat store keeps every row.
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Attachment, Conversation, CursorPage, Message, MessagePart } from '../../../src/api/contract/index.ts';
import type { ModelEvent, ModelRequest } from '../../core/llm/types.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { ENV_ACCOUNT_IDS } from '../accounts/env-accounts.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { chatBillingSeam } from '../chat/billing.ts';
import { importChats } from './chat-import.ts';

async function* answer(request: ModelRequest): AsyncGenerator<ModelEvent> {
  await Promise.resolve();
  const asked = request.messages.at(-1)?.content.find((part) => part.type === 'text');
  yield { type: 'text', text: `answer to ${asked?.type === 'text' ? (asked.text.split('\n')[0] ?? '?') : '?'}` };
  yield { type: 'done', reason: 'stop' };
}

const SOURCE: MessagePart = {
  type: 'citation',
  id: 'src-1',
  title: 'Lighthouses of the North Sea',
  url: 'https://example.org/lighthouses',
  snippet: 'A lighthouse is a tower with a light that guides ships.',
};

describe('the Chat tab’s chats brought into sessions', () => {
  let t: TestServer;
  beforeAll(async () => {
    t = await testServer({
      LLM_FAKE_DELAY_MS: '1',
      ANTHROPIC_API_KEY: 'sk-ant-import-test',
      CUCK_QUALITY_ARM: 'tierA',
    });
    chatBillingSeam.providerFor = () => ({ id: 'fake', stream: answer });
    const pool = await t.request('PUT', '/v1/ai-pools', {
      body: { level: 'person', ownerId: LOCAL_USER_ID, accountIds: [ENV_ACCOUNT_IDS.anthropic], borrowFrom: null },
    });
    expect(pool.statusCode, pool.body).toBe(200);
  });
  afterAll(async () => {
    chatBillingSeam.providerFor = undefined;
    await t.close();
  });

  const call = async <T>(method: string, url: string, body?: Record<string, unknown>): Promise<T> => {
    const response = await t.request(method, url, body === undefined ? {} : { body });
    expect(response.statusCode, `${method} ${url}: ${response.body}`).toBe(200);
    return response.json<T>();
  };
  const upload = async (text: string, name: string): Promise<Attachment> => {
    const bytes = Buffer.from(text);
    const started = await call<{ uploadId: string }>('POST', '/v1/uploads', {
      name,
      mimeType: 'text/plain',
      sizeBytes: bytes.length,
    });
    await t.request('PUT', `/v1/uploads/${started.uploadId}/chunks/0`, {
      body: bytes,
      headers: { 'content-type': 'application/octet-stream' },
    });
    return call<Attachment>('POST', `/v1/uploads/${started.uploadId}/complete`);
  };
  const send = async (conversationId: string, content: string, attachmentIds: string[] = []) => {
    const response = await t.request('POST', `/v1/conversations/${conversationId}/messages`, {
      body: { clientMessageId: randomUUID(), assistantClientMessageId: randomUUID(), content, attachmentIds },
    });
    expect(response.body).toContain('message.completed');
  };
  const chatPage = async (id: string) =>
    (await call<CursorPage<Message>>('GET', `/v1/conversations/${id}/messages?limit=50`)).data;
  const sessionPage = async (id: string) =>
    (await call<CursorPage<Message>>('GET', `/v1/code/sessions/${id}/messages?limit=50`)).data;
  const sessionOf = async (conversationId: string): Promise<string> =>
    (
      await sql<{
        s: string;
      }>`select agent_session_id as s from chat_conversations where id = ${conversationId}`.execute(t.handle.db)
    ).rows[0]?.s ?? '';
  const count = async (table: string): Promise<number> =>
    Number((await sql<{ n: number }>`select count(*) as n from ${sql.table(table)}`.execute(t.handle.db)).rows[0]?.n);

  let live: Conversation;
  const old = randomUUID();

  it('plans in a dry run and writes nothing', async () => {
    live = await call<Conversation>('POST', '/v1/conversations', {});
    const notes = await upload('the trip notes', 'notes.txt');
    await send(live.id, 'plan a trip', [notes.id]);
    await send(live.id, 'and the budget?');
    const firstReply = (await chatPage(live.id)).find((message) => message.role === 'assistant');
    await call('POST', `/v1/conversations/${live.id}/messages/${firstReply?.id ?? ''}/feedback`, { value: 'up' });

    // A chat from before the agent: words, a reply, and a regenerated reply (the second one on show).
    const at = (minutes: number) => new Date(Date.UTC(2026, 10, 1, 9, minutes)).toISOString();
    const db = t.handle.db;
    await sql`insert into chat_conversations (id, org_id, owner_id, kind, title, created_at, updated_at)
      values (${old}, ${LOCAL_ORG_ID}, ${LOCAL_USER_ID}, 'assistant', 'Old chat', ${at(0)}, ${at(5)})`.execute(db);
    const row = (
      id: string,
      parent: string | null,
      active: string | null,
      onPath: boolean,
      position: number,
      role: 'user' | 'assistant',
      content: string,
      minute: number,
    ) =>
      sql`insert into chat_messages (id, org_id, conversation_id, parent_id, active_child_id, on_path, position, role,
        author_kind, author_id, content, status, created_at)
        values (${id}, ${LOCAL_ORG_ID}, ${old}, ${parent}, ${active}, ${onPath ? 1 : 0}, ${position}, ${role},
        ${role}, ${role === 'user' ? LOCAL_USER_ID : 'assistant'}, ${content}, 'complete', ${at(minute)})`.execute(db);
    const [u1, a1, a1b] = [randomUUID(), randomUUID(), randomUUID()];
    await row(u1, null, a1b, true, 1, 'user', 'what is a lighthouse?', 1);
    await row(a1, u1, null, false, 2, 'assistant', 'A tower.', 2);
    await row(a1b, u1, null, true, 2, 'assistant', 'A tower with a light for ships.', 3);
    // The reply on show cites a source (a knowledge-base or web answer's numbered source).
    await sql`update chat_messages set parts = ${JSON.stringify([SOURCE])} where id = ${a1b}`.execute(db);

    const turns = await count('agent_turns');
    const report = await importChats(t.built.services, { dryRun: true });
    expect(report.conversations.find((c) => c.conversationId === live.id)).toMatchObject({
      session: 'existing',
      turnsMade: 0,
      turnsPlaced: 2,
      attachments: 1,
      ratings: 1,
    });
    expect(report.conversations.find((c) => c.conversationId === old)).toMatchObject({
      session: 'new',
      turnsMade: 2,
      versionsOff: 1,
      uncarriedParts: 0,
    });
    expect(await count('agent_turns')).toBe(turns);
    expect(await count('agent_session_imports')).toBe(0);
    expect(await sessionOf(old)).toBe('');
  });

  it('a migrated chat reads the same on its session, with its file, thumbs and versions', async () => {
    const chatRows = await count('chat_messages');
    await importChats(t.built.services, { dryRun: false });
    const shown = (messages: readonly Message[]) => messages.map((message) => [message.role, message.content]);

    const session = await sessionOf(live.id);
    const page = await sessionPage(session);
    expect(shown(page)).toEqual(shown(await chatPage(live.id)));
    expect(page[0]?.parts?.flatMap((part) => (part.type === 'attachment' ? [part.attachment.name] : []))).toEqual([
      'notes.txt',
    ]);
    expect(page[1]?.feedback).toEqual({ value: 'up', reason: null });

    const moved = await sessionOf(old);
    expect(moved).not.toBe('');
    const oldPage = await sessionPage(moved);
    expect(shown(oldPage)).toEqual(shown(await chatPage(old)));
    expect(oldPage[0]?.versions?.ids).toHaveLength(2);
    expect(oldPage[0]?.versions?.index).toBe(1);
    // Its sources came with it, as the reply's own parts.
    expect(oldPage[1]?.parts?.filter((part) => part.type === 'citation')).toEqual([SOURCE]);
    // The older reply is a version the person can switch to.
    await call('POST', `/v1/code/sessions/${moved}/messages/${oldPage[0]?.versions?.ids[0] ?? ''}/show`);
    expect((await sessionPage(moved))[1]?.content).toBe('A tower.');

    // Rerunnable, and the chat store keeps every row.
    const again = await importChats(t.built.services, { dryRun: false });
    expect(again.conversations.every((c) => c.session === 'unchanged' || c.session === 'skipped')).toBe(true);
    // Back on the reply that cites: its source once, not doubled by the second run.
    await call('POST', `/v1/code/sessions/${moved}/messages/${oldPage[0]?.versions?.ids[1] ?? ''}/show`);
    expect((await sessionPage(moved))[1]?.parts?.filter((part) => part.type === 'citation')).toEqual([SOURCE]);
    expect(await count('chat_messages')).toBe(chatRows);
  });
});
