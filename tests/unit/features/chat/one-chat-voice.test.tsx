/**
 * Voice mode on New chat (`media.voiceMode`) starts a chat on sessions: opening it starts a projectless chat with the
 * choices made on New chat (`startProjectlessChat`, never the chat store's `createConversation`), and the voice
 * session talks in that chat (`startVoiceSession` names it), so its turns land in the one chat.
 *
 * Negative control: after one chat step 17 voice mode on New chat asked the server for a new chat-store conversation
 * (no `conversationId`), which the one chat would then open as "not moved yet".
 */
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import { t } from '../../../../src/copy/index.ts';
import { createChatTestEnv, disposeChatTestEnvs, stubJsdomScrollerHeight } from '../../chat/harness.tsx';
import { fakeAudioOutput, fakeVoiceStream } from '../../media/fakes.ts';
import { openNewChat } from './conversation.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true },
    media: { voiceMode: true },
  }),
);

stubJsdomScrollerHeight();

class NoResizeObserver {
  observe(): void {
    // jsdom lays nothing out.
  }
  unobserve(): void {
    // Nothing observed.
  }
  disconnect(): void {
    // Nothing observed.
  }
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', NoResizeObserver);
});
afterEach(() => {
  cleanup();
  disposeChatTestEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('voice mode on New chat', () => {
  it('pins the switch on', () => {
    expect(CAPABILITIES.media.voiceMode).toBe(true);
  });

  it('starts a chat on sessions and talks in it', async () => {
    const env = createChatTestEnv({
      platform: { voiceStream: () => fakeVoiceStream(), audioOutput: () => fakeAudioOutput() },
    });
    const api = env.services.api;
    const start = vi.spyOn(api, 'startProjectlessChat');
    const create = vi.spyOn(api, 'createConversation');
    const voice = vi.spyOn(api, 'startVoiceSession');
    openNewChat(env);
    const options = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-ui="composer-menu-trigger"]');
      if (found === null) throw new Error('no options menu');
      return found;
    });
    fireEvent.click(options);
    fireEvent.click(await screen.findByRole('button', { name: t('chat.voice.title') }));
    expect(await screen.findByRole('dialog', { name: t('chat.voice.title') })).toBeInTheDocument();
    await waitFor(() => {
      expect(voice).toHaveBeenCalled();
    });
    expect(start).toHaveBeenCalledTimes(1);
    const started = start.mock.results[0];
    if (started?.type !== 'return') throw new Error('a started chat expected');
    const chat = await started.value;
    expect(voice.mock.calls[0]?.[0]).toEqual(expect.objectContaining({ conversationId: chat.id }));
    expect(create).not.toHaveBeenCalled();
  });
});
