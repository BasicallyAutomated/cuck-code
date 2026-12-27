/**
 * Voice on sessions (Chat One decision 2, 2026-12-09 "finish it"): in a projectless chat, on the desk and on a
 * phone-sized layout, the microphone beside Send records a turn, the engine hears it (the mock hears a scripted line)
 * and the words land in the chat as the person's message.
 */
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createInProcessApiClient } from '../../../../src/api/index.ts';
import type { MarkdownClient } from '../../../../src/app/markdown/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { ChatPage } from '../../../../src/features/code/views/chats/ChatPage.tsx';
import { VOICE_TURN_HEARD } from '../../../../src/mocks/voice.mock.ts';
import { DEFAULT_SCENARIO } from '../../../../src/mocks/scenario.ts';
import type { PlatformVoiceRecorder } from '../../../../src/platform/index.ts';
import {
  createFakeLayoutController,
  createFakePlatform,
  createTestServices,
  renderRoutes,
} from '../../shell/harness.tsx';

afterEach(cleanup);

const recorder = (): PlatformVoiceRecorder => ({
  start: () => Promise.resolve(),
  stop: () => Promise.resolve({ blob: new Blob([new Uint8Array([7, 7])]), mimeType: 'audio/webm', durationMs: 1_200 }),
  cancel: () => undefined,
  level: () => 0.2,
});

describe.each(['expanded', 'compact'] as const)('voice in a projectless chat (%s)', (layout) => {
  it('the microphone sends what was said as the person’s message', async () => {
    const handle = createInProcessApiClient({
      scenario: DEFAULT_SCENARIO,
      seed: 1,
      deltaSink: () => undefined,
      latencyScale: 0,
    });
    const chat = await handle.client.startProjectlessChat({});
    renderRoutes([{ path: '/', element: <ChatPage sessionId={chat.id} /> }], {
      services: createTestServices({
        api: handle.client,
        apiHandle: handle,
        platform: createFakePlatform({ voiceRecorder: recorder }),
        markdown: {
          store: { get: () => undefined, subscribe: () => () => undefined },
          openStream: () => undefined,
          closeStream: () => undefined,
          renderMessages: () => Promise.resolve(),
        } as unknown as MarkdownClient,
      }),
      layout: createFakeLayoutController(layout),
    });
    const mic = await screen.findByRole('button', { name: t('code.voice.composerTalk') });
    await waitFor(
      () => {
        expect(mic).toBeEnabled();
      },
      { timeout: 5000 },
    );
    fireEvent.click(mic);
    fireEvent.click(await screen.findByRole('button', { name: t('code.voice.composerSend') }));
    const heard = VOICE_TURN_HEARD[0] ?? '';
    expect(await screen.findByText(heard, {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: t('code.voice.bar') })).toBeInTheDocument();
  });
});
