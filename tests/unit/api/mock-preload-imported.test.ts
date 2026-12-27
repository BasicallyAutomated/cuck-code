/**
 * The dev hook `preloadMessages` (tests/e2e/chat/perf.spec.ts seeds the 10,000-message chat with it) on an imported
 * conversation: the conversation stays imported, and its session's turns are the new thread's, also when that session
 * was opened before the preload.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { importedSessionId, MOCK_CONVERSATION_IDS } from '../../../src/mocks/chat.mock.ts';
import { backend, ctx, disposeMockBackends } from './mock-harness.ts';

afterEach(() => {
  disposeMockBackends();
});

describe.skipIf(!CAPABILITIES.code.enabled)('preloadMessages on an imported chat', () => {
  const huge = MOCK_CONVERSATION_IDS.huge;
  const session = importedSessionId(huge);

  it('keeps the conversation imported, its session holding the preloaded thread', async () => {
    const mock = backend();
    await mock.preloadMessages(huge, 50);
    const conversation = await mock.getConversation(huge, ctx());
    expect(conversation.session).toEqual({ id: session, imported: true });
    expect(await mock.getCodeSession(session, ctx())).toMatchObject({ projectless: true, messageCount: 50 });
    const turns = await mock.listCodeSessionMessages(session, { limit: 100 }, ctx());
    expect(turns.data).toHaveLength(50);
  });

  it('makes an opened session again from the new thread', async () => {
    const mock = backend();
    await mock.preloadMessages(huge, 50);
    expect((await mock.listCodeSessionMessages(session, { limit: 100 }, ctx())).data).toHaveLength(50);
    await mock.preloadMessages(huge, 20);
    expect(await mock.getCodeSession(session, ctx())).toMatchObject({ messageCount: 20 });
    expect((await mock.listCodeSessionMessages(session, { limit: 100 }, ctx())).data).toHaveLength(20);
  });
});
