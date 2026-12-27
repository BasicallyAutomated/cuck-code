/**
 * The media capabilities off (config/capabilities.ts › media, pinned): no voice button on the new chat even where the
 * platform could stream, no call buttons and no call layer, and a video file in a message stays a file tile (no media
 * request).
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Attachment } from '../../../src/api/contract/index.ts';
import { t } from '../../../src/copy/index.ts';
import { feature as chatFeature } from '../../../src/features/chat/feature.ts';
import { MessageFiles } from '../../../src/features/chat/timeline/parts.tsx';
import { MESSENGER_IDS } from '../../../src/mocks/messaging.mock.ts';
import { createChatTestEnv, disposeChatTestEnvs, settle, stubJsdomScrollerHeight } from '../chat/harness.tsx';
import { openConversation, openNewChat, requested } from '../features/chat/conversation.tsx';
import { createTestServices, TestProviders } from '../shell/harness.tsx';
import { fakeAudioOutput, fakeMedia, fakeVoiceStream } from './fakes.ts';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    messaging: { enabled: true },
    media: {
      voiceMode: false,
      calls: false,
      screenShare: false,
      imageGeneration: false,
      imageEditing: false,
      videoPlayback: false,
    },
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
});

const platform = () => ({
  voiceStream: () => fakeVoiceStream(),
  audioOutput: () => fakeAudioOutput(),
  media: fakeMedia(),
});

describe('media off', () => {
  // Test update (one chat, step 17, owner-approved): voice mode is offered on the new chat's composer (an open chat
  // is the one chat's surface); the reply that made pictures was drawn by the chat store's assistant view, now gone.
  it('no voice button on the new chat, and no voice request', async () => {
    const env = createChatTestEnv({ platform: platform() });
    openNewChat(env);
    await screen.findByRole('textbox', { name: t('chat.composer.label') });
    // No Voice conversation row in the composer's options menu.
    const options = document.querySelector<HTMLElement>('[data-ui="composer-menu-trigger"]');
    if (options !== null) {
      fireEvent.click(options);
      await waitFor(() => {
        expect(document.querySelector('[data-ui="composer-menu"]')).not.toBeNull();
      });
      expect(document.querySelector('[data-ui="composer-menu"]')?.textContent).not.toContain(t('chat.voice.title'));
      fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    }
    await settle(10);
    const served = await requested(env);
    for (const endpoint of ['listVoices', 'startVoiceSession']) {
      expect(served.has(endpoint), endpoint).toBe(false);
    }
  });

  it('no call buttons in a messenger conversation, and no call layer', async () => {
    const env = createChatTestEnv({ platform: platform() });
    openConversation(env, MESSENGER_IDS.alex);
    await settle(20);
    expect(screen.queryByRole('button', { name: t('chat.calls.audio') })).toBeNull();
    expect(screen.queryByRole('button', { name: t('chat.calls.video') })).toBeNull();
    expect(chatFeature.overlays).toEqual([]);
  });

  it('a video file stays a file tile', async () => {
    const env = createChatTestEnv();
    const services = createTestServices({ api: env.services.api });
    const video: Attachment = {
      id: 'att-video',
      name: 'harbour.webm',
      mimeType: 'video/webm',
      sizeBytes: 12_000,
      url: 'https://files.example/harbour.webm',
      createdAt: '2026-10-01T00:00:00.000Z',
    };
    render(
      <TestProviders services={services}>
        <MessageFiles files={[video]} />
      </TestProviders>,
    );
    await settle(10);
    expect(document.querySelector('[data-ui="attachment-tile"]')).not.toBeNull();
    expect(document.querySelector('[data-ui="video-player"]')).toBeNull();
    expect((await requested(env)).has('fetchAttachmentMedia')).toBe(false);
  });
});
