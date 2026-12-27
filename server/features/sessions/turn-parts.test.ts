/**
 * A reply's documents and apps on its session turn (one chat, lane 15d item 1; ./turn-parts.ts): the `document` and
 * `app` parts a Chat-tab reply carried (its canvas cards: a document it wrote, an app it made) are kept on the turn
 * the import makes of it, and the session's pages and the whole message carry them on that reply, where the one
 * chat's canvas reads them. Local SQLite, the real routes.
 *
 * Fails before: the import counted those parts (`uncarriedParts`) and dropped them; the turn's reply had none.
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CursorPage, Message, MessagePart } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { importChats } from './chat-import.ts';

const DOCUMENT: MessagePart = {
  type: 'document',
  documentId: 'doc-1',
  action: 'created',
  title: 'Launch plan',
  version: 1,
  summary: 'A launch plan in five sections',
};
const APP: MessagePart = {
  type: 'app',
  appId: 'app-1',
  action: 'created',
  title: 'Habit tracker',
  version: 1,
  summary: 'A habit tracker with a weekly chart',
};

describe('a reply’s documents and apps on its session turn', () => {
  let t: TestServer;
  beforeAll(async () => {
    t = await testServer({ LLM_FAKE_DELAY_MS: '1' });
  });
  afterAll(async () => {
    await t.close();
  });

  const call = async <T>(method: string, url: string): Promise<T> => {
    const response = await t.request(method, url);
    expect(response.statusCode, `${method} ${url}: ${response.body}`).toBe(200);
    return response.json<T>();
  };

  it('the import keeps them on the reply’s turn; its pages and the whole message carry them', async () => {
    const chat = randomUUID();
    const at = (minutes: number) => new Date(Date.UTC(2026, 10, 2, 9, minutes)).toISOString();
    const db = t.handle.db;
    await sql`insert into chat_conversations (id, org_id, owner_id, kind, title, created_at, updated_at)
      values (${chat}, ${LOCAL_ORG_ID}, ${LOCAL_USER_ID}, 'assistant', 'Plans', ${at(0)}, ${at(5)})`.execute(db);
    const [asked, reply] = [randomUUID(), randomUUID()];
    await sql`insert into chat_messages (id, org_id, conversation_id, parent_id, active_child_id, on_path, position, role,
      author_kind, author_id, content, status, created_at)
      values (${asked}, ${LOCAL_ORG_ID}, ${chat}, ${null}, ${reply}, 1, 1, 'user', 'user', ${LOCAL_USER_ID},
      'draft a launch plan and a habit tracker', 'complete', ${at(1)})`.execute(db);
    await sql`insert into chat_messages (id, org_id, conversation_id, parent_id, active_child_id, on_path, position, role,
      author_kind, author_id, content, status, parts, created_at)
      values (${reply}, ${LOCAL_ORG_ID}, ${chat}, ${asked}, ${null}, 1, 2, 'assistant', 'assistant', 'assistant',
      'Here they are.', 'complete', ${JSON.stringify([{ type: 'text', text: 'Here they are.' }, DOCUMENT, APP])},
      ${at(2)})`.execute(db);

    const report = await importChats(t.built.services, { dryRun: false });
    const imported = report.conversations.find((one) => one.conversationId === chat);
    expect(imported?.uncarriedParts).toBe(0);
    const sessionId = imported?.sessionId ?? '';

    const page = await call<CursorPage<Message>>('GET', `/v1/code/sessions/${sessionId}/messages?limit=50`);
    const answer = page.data.find((message) => message.role === 'assistant');
    expect(answer?.parts?.filter((part) => part.type === 'document' || part.type === 'app')).toEqual([DOCUMENT, APP]);
    const whole = await call<Message>('GET', `/v1/code/sessions/${sessionId}/messages/${answer?.id ?? ''}`);
    expect(whole.parts?.filter((part) => part.type === 'document' || part.type === 'app')).toEqual([DOCUMENT, APP]);

    // Rerunnable: a second import keeps one copy of each.
    await importChats(t.built.services, { dryRun: false });
    const again = await call<CursorPage<Message>>('GET', `/v1/code/sessions/${sessionId}/messages?limit=50`);
    expect(
      again.data.find((message) => message.role === 'assistant')?.parts?.filter((part) => part.type === 'app'),
    ).toHaveLength(1);
  });
});
