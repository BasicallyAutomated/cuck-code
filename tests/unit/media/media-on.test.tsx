/**
 * The media capabilities on (config/capabilities.ts › media, pinned): the new chat's composer offers voice mode, which
 * opens the full-screen voice view; a messenger conversation offers audio and video calls; a video file in a message
 * plays in place.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Attachment } from '../../../src/api/contract/index.ts';
import { t } from '../../../src/copy/index.ts';
import { feature as chatFeature } from '../../../src/features/chat/feature.ts';
import { MessageFiles } from '../../../src/features/chat/timeline/parts.tsx';
import { MESSENGER_IDS } from '../../../src/mocks/messaging.mock.ts';
import { createChatTestEnv, disposeChatTestEnvs, stubJsdomScrollerHeight } from '../chat/harness.tsx';
import { openConversation, openNewChat } from '../features/chat/conversation.tsx';
import { createTestServices, TestProviders } from '../shell/harness.tsx';
import { fakeAudioOutput, fakeMedia, fakeVoiceStream } from './fakes.ts';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    messaging: { enabled: true },
    media: {
      voiceMode: true,
      calls: true,
      screenShare: true,
      imageGeneration: true,
      imageEditing: true,
      videoPlayback: true,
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

describe('media on', () => {
  // Test update (one chat, step 17, owner-approved): voice mode is offered on the new chat's composer (an open chat
  // is the one chat's surface); the case of a reply making pictures in the chat store's assistant view went with it.
  it('the new chat’s composer offers voice mode, which opens the voice conversation', async () => {
    const env = createChatTestEnv({ platform: platform() });
    openNewChat(env);
    // Voice conversation is the composer's options menu's last row (A2.40).
    const options = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-ui="composer-menu-trigger"]');
      if (found === null) throw new Error('no options menu');
      return found;
    });
    fireEvent.click(options);
    fireEvent.click(await screen.findByRole('button', { name: t('chat.voice.title') }));
    expect(await screen.findByRole('dialog', { name: t('chat.voice.title') })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: t('chat.voice.transcript') })).toBeInTheDocument();
  });

  it('a messenger conversation offers audio and video calls; the chat ships the call layer', async () => {
    const env = createChatTestEnv({ platform: platform() });
    openConversation(env, MESSENGER_IDS.alex);
    expect(await screen.findByRole('button', { name: t('chat.calls.audio') })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('chat.calls.video') })).toBeInTheDocument();
    expect(chatFeature.overlays?.map((overlay) => overlay.id)).toEqual(['chat.calls']);
  });

  it('a video file in a message plays in place', async () => {
    const services = createTestServices({ api: createChatTestEnv().services.api });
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
    // Loading first (the file is not in this session's uploads), then the player or its failure: never a file tile.
    await waitFor(() => {
      expect(screen.getByText(t('media.player.failed', { name: video.name }))).toBeInTheDocument();
    });
    expect(document.querySelector('[data-ui="attachment-tile"]')).toBeNull();
  });
});
