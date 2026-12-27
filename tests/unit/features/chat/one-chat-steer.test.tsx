/**
 * A message sent while a reply runs in a Chat-tab chat lands as a steer (one-chat step 15c, owner decision D2: the
 * Chat tab's client queue retires). Over the in-process mock backend and the real one chat's surface (the Code tab's
 * projectless chat page, placed by the Chat tab's SessionThread), the reply held running: the second message goes to
 * the running reply (`steerCodeMessage`), waits above the composer, and nothing is queued on the client or sent to the
 * chat store. A new chat's first message (New chat's `opening`) is sent once when the chat opens.
 *
 * Negative control: before this step `/chat/<session id>` opened the chat store's view, whose mid-reply send queued the
 * message on the client and never steered.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { StreamHandle } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { SessionThread } from '../../../../src/features/chat/sessions/SessionThread.tsx';
import { createChatTestEnv, disposeChatTestEnvs, stubJsdomScrollerHeight } from '../../chat/harness.tsx';
import { TestProviders } from '../../shell/harness.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, { code: { enabled: true } }),
);

stubJsdomScrollerHeight();
beforeAll(async () => {
  await import('../../../../src/workers/markdown/pipeline.ts');
});
afterEach(() => {
  cleanup();
  disposeChatTestEnvs();
  vi.restoreAllMocks();
});

/** A reply that keeps running (its stream never ends). */
const running = (): StreamHandle => ({
  docId: 'reply-held',
  done: new Promise(() => undefined),
  cancel: vi.fn(),
  detach: vi.fn(),
});

async function openChat(opening?: { readonly text: string }) {
  const env = createChatTestEnv();
  const chat = await env.services.api.startProjectlessChat({});
  const send = vi.spyOn(env.services.api, 'sendCodeMessage').mockImplementation(running);
  const steer = vi.spyOn(env.services.api, 'steerCodeMessage');
  const createConversation = vi.spyOn(env.services.api, 'createConversation');
  const sendToStore = vi.spyOn(env.services.api, 'sendMessage');
  const state = opening === undefined ? null : { opening: { text: opening.text, attachments: [] } };
  render(
    <TestProviders services={env.services}>
      <MemoryRouter initialEntries={[{ pathname: `/chat/${chat.id}`, state }]}>
        <Routes>
          <Route
            path="/chat/:id"
            element={<SessionThread id={chat.id} compact={false} fallback={() => <p>chat store view</p>} />}
          />
        </Routes>
      </MemoryRouter>
    </TestProviders>,
  );
  const field = await waitFor(
    () => {
      const box = screen.getByRole('textbox', { name: t('code.chats.composerLabel') });
      expect(box).toBeEnabled();
      return box;
    },
    { timeout: 8000 },
  );
  return { chat, field, send, steer, createConversation, sendToStore };
}

describe('a Chat-tab chat on sessions', () => {
  it('steers a running reply with a message sent meanwhile; nothing is queued on the client', async () => {
    const { chat, field, send, steer, createConversation, sendToStore } = await openChat();
    fireEvent.change(field, { target: { value: 'Plan a trip to Lisbon' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => {
      expect(send).toHaveBeenCalledTimes(1);
    });
    expect(send.mock.calls[0]?.[1]).toMatchObject({ content: 'Plan a trip to Lisbon' });

    fireEvent.change(field, { target: { value: 'Keep it under 500 euros' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => {
      expect(steer).toHaveBeenCalledWith(chat.id, expect.objectContaining({ content: 'Keep it under 500 euros' }));
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(createConversation).not.toHaveBeenCalled();
    expect(sendToStore).not.toHaveBeenCalled();
    expect(screen.queryByRole('region', { name: t('chat.queued.region') })).toBeNull();
  });

  it('sends a new chat’s first message once, when the chat opens', async () => {
    const { send } = await openChat({ text: 'Hello there' });
    await waitFor(() => {
      expect(send).toHaveBeenCalledTimes(1);
    });
    expect(send.mock.calls[0]?.[1]).toMatchObject({ content: 'Hello there' });
  });
});
