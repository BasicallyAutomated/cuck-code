/**
 * `media.sessionVoice` off: a chat has no voice (the hook returns null, so no microphone or bar is drawn) and the
 * platform's recorder is never asked for.
 */
import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import type { PlatformVoiceRecorder } from '../../../platform/index.ts';
import { createFakePlatform, createTestServices, TestProviders } from '../../../../tests/unit/shell/harness.tsx';
import { useChatVoice } from './use-chat-voice.ts';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../../tests/setup/capabilities.ts')).withSwitches(importOriginal, {
    media: { sessionVoice: false },
  }),
);

describe('media.sessionVoice off', () => {
  it('pins the switch off', () => {
    expect(CAPABILITIES.media.sessionVoice).toBe(false);
  });

  it('a chat has no voice, though the platform can record', () => {
    const recorder = vi.fn<() => PlatformVoiceRecorder>();
    const services = createTestServices({ platform: createFakePlatform({ voiceRecorder: recorder }) });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <TestProviders services={services}>{children}</TestProviders>
    );
    const { result } = renderHook(() => useChatVoice({ chatKey: 's1', send: vi.fn(), running: false, messages: [] }), {
      wrapper,
    });
    expect(result.current).toBeNull();
  });
});
