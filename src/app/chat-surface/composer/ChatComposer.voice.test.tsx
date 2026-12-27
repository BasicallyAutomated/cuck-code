/**
 * The composer's voice slot (voice on sessions): with a voice the microphone sits in the composer line and the voice
 * bar above the field once a turn starts; the words heard go out through the composer's host; editing a message
 * hides the microphone; no voice, no microphone.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useSyncExternalStore } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../../../api/index.ts';
import { t } from '../../../copy/index.ts';
import { createTestServices, TestProviders } from '../../../../tests/unit/shell/harness.tsx';
import { ChatVoiceController } from '../voice/voice-turn.ts';
import { ChatComposer, type ChatComposerProps } from './ChatComposer.tsx';

afterEach(cleanup);

const api = new Proxy({} as ApiClient, {
  get: (_target, property) => (property === 'subscribe' ? () => () => undefined : () => new Promise(() => undefined)),
});

function Composer({ controller, ...props }: Partial<ChatComposerProps> & { controller: ChatVoiceController | null }) {
  const snapshot = useSyncExternalStore(
    controller?.subscribe ?? (() => () => undefined),
    controller?.getSnapshot ?? (() => null),
  );
  return (
    <ChatComposer
      label={t('code.chats.composerLabel')}
      placeholder={t('code.chats.placeholder')}
      draftKey="voice-slot-test"
      onSend={vi.fn()}
      onStop={vi.fn()}
      running={false}
      disabled={false}
      options={null}
      voice={controller === null || snapshot === null ? null : { controller, snapshot }}
      {...props}
    />
  );
}

function voiceController(sent: string[]): ChatVoiceController {
  const controller = new ChatVoiceController({
    recorder: () => ({
      start: () => Promise.resolve(),
      stop: () => Promise.resolve({ blob: new Blob([new Uint8Array([1])]), mimeType: 'audio/webm', durationMs: 900 }),
      cancel: () => undefined,
      level: () => 0,
    }),
    transcribe: () => Promise.resolve({ kind: 'text', text: 'Open the failing test' }),
    speech: null,
    language: 'en',
  });
  controller.send = (text) => sent.push(text);
  return controller;
}

describe('ChatComposer › voice', () => {
  it('the microphone in the line opens the voice bar, and the words heard are sent', async () => {
    const sent: string[] = [];
    render(
      <TestProviders services={createTestServices({ api })}>
        <Composer controller={voiceController(sent)} />
      </TestProviders>,
    );
    await userEvent.click(screen.getByRole('button', { name: t('code.voice.composerTalk') }));
    expect(await screen.findByRole('group', { name: t('code.voice.bar') })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t('code.voice.composerSend') }));
    await waitFor(() => {
      expect(sent).toEqual(['Open the failing test']);
    });
  });

  it('no microphone while a message is edited, nor without a voice', () => {
    render(
      <TestProviders services={createTestServices({ api })}>
        <Composer controller={voiceController([])} editing={{ messageId: 'm1', content: 'words' }} />
      </TestProviders>,
    );
    expect(screen.queryByRole('button', { name: t('code.voice.composerTalk') })).toBeNull();
    cleanup();
    render(
      <TestProviders services={createTestServices({ api })}>
        <Composer controller={null} />
      </TestProviders>,
    );
    expect(screen.queryByRole('button', { name: t('code.voice.composerTalk') })).toBeNull();
  });
});
