/**
 * Voice mode from New chat in the mock (one chat 17d; NewChatView starts the projectless chat and names it to voice
 * mode, 17b): a voice session started for a chat on sessions lands in THAT session: the session answers its id as the
 * conversation, the person's words and the spoken reply are saved there as they are said, and ending it counts them.
 * A conversation of the chat store keeps working as before.
 *
 * Negative control: before 17d the mock knew only chat-store ids, so it made a new chat-store conversation ("Voice
 * chat") and the turns never reached the chat New chat had opened.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { VOICE_HEARD, VOICE_REPLIES } from '../../../src/mocks/voice.mock.ts';
import { backend, ctx, disposeMockBackends } from './mock-harness.ts';

afterEach(() => {
  disposeMockBackends();
});

describe.skipIf(!CAPABILITIES.code.enabled)('voice mode in a chat on sessions (mock)', () => {
  it('saves the turns in the named session and answers its id', async () => {
    const mock = backend();
    mock.setRealtime(true);
    const chat = await mock.startProjectlessChat({}, ctx());
    const session = await mock.startVoiceSession(
      { conversationId: chat.id, speed: 1, inputMimeType: 'audio/webm;codecs=opus' },
      ctx(),
    );
    expect(session.conversationId).toBe(chat.id);

    // The person says one line (two chunks) and ends their turn; the reply is spoken and saved.
    mock.sendRealtime({ type: 'voice.audio', sessionId: session.id, segment: 0, seq: 0, data: 'AAAA' });
    mock.sendRealtime({ type: 'voice.audio', sessionId: session.id, segment: 0, seq: 1, data: 'AAAA' });
    mock.sendRealtime({ type: 'voice.commit', sessionId: session.id, segment: 0 });
    await vi.waitFor(async () => {
      const page = await mock.listCodeSessionMessages(chat.id, { limit: 20 }, ctx());
      expect(page.data.map((message) => [message.role, message.content])).toEqual([
        ['user', VOICE_HEARD[0]],
        ['assistant', VOICE_REPLIES[0]],
      ]);
    });
    const ended = await mock.endVoiceSession(session.id, ctx());
    expect(ended).toMatchObject({ conversationId: chat.id, turns: 2 });
    expect((await mock.getCodeSession(chat.id, ctx())).messageCount).toBe(2);
  });
});
