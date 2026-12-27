import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { resetAnnouncerForTests, subscribeAnnouncements } from '../../Announcer/store.ts';
import { VoiceStatus } from './VoiceStatus.tsx';

afterEach(cleanup);

describe('VoiceStatus', () => {
  it('shows the activity in words with the hint, and announces each change once', () => {
    resetAnnouncerForTests();
    const listener = vi.fn();
    const off = subscribeAnnouncements(listener);
    const { rerender } = render(<VoiceStatus activity="listening" hint={t('gallery.voiceMode.voiceStatus.hint')} />);
    expect(screen.getByText(t('ui.voice.activity.listening'))).toBeInTheDocument();
    expect(screen.getByText(t('gallery.voiceMode.voiceStatus.hint'))).toBeInTheDocument();
    expect(listener).not.toHaveBeenCalled();
    act(() => {
      rerender(<VoiceStatus activity="thinking" />);
    });
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ message: t('ui.voice.activity.thinking') }));
    act(() => {
      rerender(<VoiceStatus activity="thinking" />);
    });
    expect(listener).toHaveBeenCalledTimes(1);
    off();
  });

  it('a label overrides the activity word', () => {
    render(<VoiceStatus activity="paused" label={t('gallery.voiceMode.voiceStatus.override')} />);
    expect(screen.getByText(t('gallery.voiceMode.voiceStatus.override'))).toBeInTheDocument();
    expect(screen.queryByText(t('ui.voice.activity.paused'))).toBeNull();
  });
});
