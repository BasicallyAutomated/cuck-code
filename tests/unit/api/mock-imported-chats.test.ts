/**
 * The mock serves its fixture assistant chats as the import leaves them (one chat, step 17c): each is a conversation
 * summary with `session {id, imported: true}`, and its session is a projectless chat holding the conversation's turns.
 * One fixture stays un-imported so the "hasn't moved yet" screen stays covered.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import {
  importedSessionId,
  MOCK_CONVERSATION_IDS,
  MOCK_NOT_MOVED_CONVERSATION_ID,
} from '../../../src/mocks/chat.mock.ts';
import { backend, ctx, disposeMockBackends, failure } from './mock-harness.ts';

afterEach(() => {
  disposeMockBackends();
});

describe.skipIf(!CAPABILITIES.code.enabled)('the mock’s imported chats', () => {
  it('serves a fixture conversation as imported, and its session holds the same turns', async () => {
    const mock = backend();
    const conversation = await mock.getConversation(MOCK_CONVERSATION_IDS.research, ctx());
    expect(conversation.session).toEqual({ id: importedSessionId('conv-research'), imported: true });
    const session = await mock.getCodeSession(importedSessionId('conv-research'), ctx());
    expect(session).toMatchObject({ projectless: true, title: conversation.title, messageCount: 4 });
    const turns = await mock.listCodeSessionMessages(session.id, { limit: 50 }, ctx());
    const old = await mock.listMessages('conv-research', { limit: 50 }, ctx());
    // The words of each turn are `<turn>:in`, the reply is the turn: what the import makes of the pairs.
    expect(turns.data.map((turn) => turn.content)).toEqual(old.data.map((message) => message.content));
    expect(turns.data.map((turn) => turn.id)).toEqual(
      old.data.flatMap((message, at) =>
        message.role === 'user' ? [`${old.data[at + 1]?.id ?? ''}:in`] : [message.id],
      ),
    );
    // A reply's sources are carried (one chat 17d: the turn keeps its citation parts); its tool calls are not.
    const kinds = new Set(turns.data.flatMap((turn) => (turn.parts ?? []).map((part) => part.type)));
    expect(kinds.has('citation')).toBe(true);
    expect(kinds.has('tool_call')).toBe(false);
  });

  it('makes a regenerated reply a version of the person’s words, and switching shows its turn', async () => {
    const mock = backend();
    const id = importedSessionId('conv-versions');
    const shown = await mock.listCodeSessionMessages(id, { limit: 50 }, ctx());
    const words = shown.data[0];
    expect(words?.versions?.ids).toHaveLength(3);
    expect(words?.versions?.index).toBe(2);
    const reply = shown.data[1]?.content ?? '';
    const first = words?.versions?.ids[0] ?? '';
    await mock.switchCodeMessageVersion(id, first, ctx());
    const switched = await mock.listCodeSessionMessages(id, { limit: 50 }, ctx());
    expect(switched.data).toHaveLength(2);
    expect(switched.data[0]?.id).toBe(first);
    expect(switched.data[0]?.versions?.index).toBe(0);
    expect(switched.data[1]?.content).not.toBe(reply);
  });

  it('lists the imported chats among the projectless chats', async () => {
    const chats = await backend().listProjectlessChats(ctx());
    expect(chats.chats.map((chat) => chat.id)).toContain(importedSessionId('conv-research'));
    expect(chats.chats.map((chat) => chat.id)).not.toContain(importedSessionId(MOCK_NOT_MOVED_CONVERSATION_ID));
  });

  it('keeps one fixture not imported (no session, nothing to open)', async () => {
    const mock = backend();
    const conversation = await mock.getConversation(MOCK_NOT_MOVED_CONVERSATION_ID, ctx());
    expect(conversation.session).toBeUndefined();
    expect(await failure(mock.getCodeSession(importedSessionId(MOCK_NOT_MOVED_CONVERSATION_ID), ctx()))).toMatchObject({
      code: 'not_found',
    });
  });
});
