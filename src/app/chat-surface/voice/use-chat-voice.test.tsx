/**
 * A chat's voice in a host: the microphone beside Send records a turn and its words go out through the host's send;
 * a reply that finishes is read aloud only once the person turned that on; the switch off, or a platform that cannot
 * record, draws no microphone and asks for nothing; a refused microphone says so in the bar; the phone draws the same.
 */
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../../../api/index.ts';
import type { Message, Transcription } from '../../../api/contract/index.ts';
import { t } from '../../../copy/index.ts';
import type { PlatformVoiceRecorder } from '../../../platform/index.ts';
import { createFakePlatform, createTestServices, TestProviders } from '../../../../tests/unit/shell/harness.tsx';
import { ChatVoiceBar, ChatVoiceMic } from './ChatVoice.tsx';
import { useChatVoice } from './use-chat-voice.ts';

afterEach(cleanup);

/** The voice bar's own status line (now, and once the bar shows). */
const barStatusNow = () => within(screen.getByRole('group', { name: t('code.voice.bar') })).getByRole('status');
const barStatus = async () =>
  within(await screen.findByRole('group', { name: t('code.voice.bar') })).getByRole('status');

const recorder = (refuse = false): PlatformVoiceRecorder => ({
  start: () => (refuse ? Promise.reject(new Error('NotAllowedError')) : Promise.resolve()),
  stop: () =>
    Promise.resolve({ blob: new Blob([new Uint8Array([9, 9, 9])]), mimeType: 'audio/webm', durationMs: 1_500 }),
  cancel: () => undefined,
  level: () => 0.3,
});

const reply = (id: string, status: Message['status'], content: string): Message => ({
  id,
  conversationId: 's1',
  role: 'assistant',
  content,
  status,
  position: 2,
  createdAt: '2026-12-09T10:00:00.000Z',
});

interface HostHandle {
  current: (message: Message) => void;
}

function Host({
  onSend,
  handle: handleRef,
  enabled,
}: {
  onSend: (text: string) => void;
  handle: HostHandle;
  enabled: boolean;
}) {
  const [running, setRunning] = useState(false);
  const [messages, setMessages] = useState<readonly Message[]>([]);
  useEffect(() => {
    handleRef.current = (message) => {
      setRunning(true);
      setMessages([{ ...message, status: 'streaming' }]);
      setTimeout(() => {
        setMessages([message]);
        setRunning(false);
      }, 0);
    };
  }, [handleRef]);
  const voice = useChatVoice({ chatKey: 's1', send: onSend, running, messages, enabled });
  return (
    <>
      <ChatVoiceBar voice={voice} running={running} />
      <ChatVoiceMic voice={voice} />
    </>
  );
}

function setup(
  options: { enabled?: boolean; refuse?: boolean; noRecorder?: boolean; phone?: boolean; heard?: Transcription } = {},
) {
  const transcribeSpeech = vi.fn(() => Promise.resolve(options.heard ?? { kind: 'text', text: 'Run the tests' }));
  const api = new Proxy({} as ApiClient, {
    get: (_target, property) =>
      property === 'transcribeSpeech'
        ? transcribeSpeech
        : property === 'subscribe'
          ? () => () => undefined
          : () => Promise.reject(new Error('not in this test')),
  });
  const platform = createFakePlatform({
    ...(options.noRecorder === true ? {} : { voiceRecorder: () => recorder(options.refuse) }),
    ...(options.phone === true ? { formFactor: 'mobile' as const, finePointer: false } : {}),
  });
  const services = createTestServices({ api, platform });
  const onSend = vi.fn();
  const handle: HostHandle = { current: () => undefined };
  const speak = vi.fn((utterance: { onend: (() => void) | null }) => {
    utterance.onend?.();
  });
  vi.stubGlobal('speechSynthesis', { speak, cancel: vi.fn() });
  vi.stubGlobal(
    'SpeechSynthesisUtterance',
    class {
      lang = '';
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readonly text: string;
      constructor(text: string) {
        this.text = text;
      }
    },
  );
  render(
    <TestProviders services={services}>
      <Host onSend={onSend} handle={handle} enabled={options.enabled ?? true} />
    </TestProviders>,
  );
  return { onSend, transcribeSpeech, handle, speak };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('voice in a chat', () => {
  it('the microphone records a turn and its words are sent as one message', async () => {
    const { onSend, transcribeSpeech } = setup();
    await userEvent.click(screen.getByRole('button', { name: t('code.voice.composerTalk') }));
    expect(await barStatus()).toHaveTextContent(t('code.voice.status.listening'));
    await userEvent.click(screen.getByRole('button', { name: t('code.voice.composerSend') }));
    await waitFor(() => {
      expect(onSend).toHaveBeenCalledWith('Run the tests');
    });
    expect(transcribeSpeech).toHaveBeenCalledWith(expect.objectContaining({ mimeType: 'audio/webm' }));
    expect(await barStatus()).toHaveTextContent(t('code.voice.status.ready'));
  });

  it('reads a finished reply aloud only once Read replies aloud is on (off by default)', async () => {
    const { handle, speak } = setup();
    await userEvent.click(screen.getByRole('button', { name: t('code.voice.composerTalk') }));
    await userEvent.click(await screen.findByRole('button', { name: t('code.voice.send') }));
    const toggle = await screen.findByRole('button', { name: t('code.voice.readAloud') });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    act(() => {
      handle.current(reply('r1', 'complete', 'First reply.'));
    });
    await waitFor(() => {
      expect(barStatusNow()).toHaveTextContent(t('code.voice.status.ready'));
    });
    expect(speak).not.toHaveBeenCalled();

    await userEvent.click(toggle);
    act(() => {
      handle.current(reply('r2', 'complete', 'All **12** tests pass.'));
    });
    await waitFor(() => {
      expect(speak).toHaveBeenCalledOnce();
    });
    expect(speak.mock.calls[0]?.[0]).toMatchObject({ text: 'All 12 tests pass.' });
    // A stopped reply is not read.
    act(() => {
      handle.current(reply('r3', 'stopped', 'Half a'));
    });
    await waitFor(() => {
      expect(barStatusNow()).toHaveTextContent(t('code.voice.status.ready'));
    });
    expect(speak).toHaveBeenCalledOnce();
    await userEvent.click(screen.getByRole('button', { name: t('code.voice.readAloud') }));
  });

  it('a refused microphone says so in the bar and nothing is sent', async () => {
    const { onSend, transcribeSpeech } = setup({ refuse: true });
    await userEvent.click(screen.getByRole('button', { name: t('code.voice.composerTalk') }));
    expect(await barStatus()).toHaveTextContent(t('code.voice.problem.refused'));
    expect(screen.getByRole('button', { name: t('code.voice.talk') })).toBeEnabled();
    expect(onSend).not.toHaveBeenCalled();
    expect(transcribeSpeech).not.toHaveBeenCalled();
  });

  it('no speech-to-text account: the bar says which account to add', async () => {
    const { onSend } = setup({ heard: { kind: 'no-account' } });
    await userEvent.click(screen.getByRole('button', { name: t('code.voice.composerTalk') }));
    await userEvent.click(await screen.findByRole('button', { name: t('code.voice.send') }));
    expect(await screen.findByText(t('code.voice.problem.noAccount'))).toBeInTheDocument();
    expect(onSend).not.toHaveBeenCalled();
  });

  it('the switch off, or a platform that cannot record: no microphone, no bar', () => {
    setup({ enabled: false });
    expect(screen.queryByRole('button', { name: t('code.voice.composerTalk') })).toBeNull();
    cleanup();
    setup({ noRecorder: true });
    expect(screen.queryByRole('button', { name: t('code.voice.composerTalk') })).toBeNull();
  });

  it('on a phone: the same microphone and bar, Close ends voice', async () => {
    setup({ phone: true });
    await userEvent.click(screen.getByRole('button', { name: t('code.voice.composerTalk') }));
    expect(await screen.findByRole('group', { name: t('code.voice.bar') })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t('code.voice.cancel') }));
    await userEvent.click(screen.getByRole('button', { name: t('code.voice.close') }));
    expect(screen.queryByRole('group', { name: t('code.voice.bar') })).toBeNull();
  });
});
