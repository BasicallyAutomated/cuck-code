import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { resetAnnouncerForTests, subscribeAnnouncements } from '@cuckcode/ui/internal/Announcer/store.ts';
import type { VoiceRecorderAdapter, VoiceRecording } from '@cuckcode/ui/internal/types.ts';
import { VoiceRecorder } from './VoiceRecorder.tsx';

afterEach(cleanup);

const RECORDING: VoiceRecording = { blob: new Blob([]), mimeType: 'audio/webm', durationMs: 3000 };

function fakeAdapter(options: { readonly refuse?: boolean } = {}): {
  readonly adapter: VoiceRecorderAdapter;
  readonly cancel: ReturnType<typeof vi.fn>;
} {
  const cancel = vi.fn();
  return {
    adapter: {
      start: () => (options.refuse === true ? Promise.reject(new Error('denied')) : Promise.resolve()),
      stop: () => Promise.resolve(RECORDING),
      cancel,
      level: () => 0.5,
    },
    cancel,
  };
}

describe('VoiceRecorder', () => {
  it('records: focus moves to Stop, Stop hands back the recording and focus returns to Record', async () => {
    const { adapter, cancel } = fakeAdapter();
    const onRecorded = vi.fn();
    render(<VoiceRecorder adapter={adapter} onRecorded={onRecorded} />);
    const record = screen.getByRole('button', { name: t('ui.chat.recorder.record') });
    record.focus();
    await userEvent.keyboard('{Enter}');
    const stop = await screen.findByRole('button', { name: t('ui.chat.recorder.stop') });
    expect(stop).toHaveFocus();
    expect(screen.getByText(t('ui.chat.recorder.recording'))).toBeInTheDocument();
    expect(screen.getByText('0:00')).toBeInTheDocument();
    await userEvent.keyboard('{Enter}');
    expect(onRecorded).toHaveBeenCalledWith(RECORDING);
    expect(await screen.findByRole('button', { name: t('ui.chat.recorder.record') })).toHaveFocus();
    expect(cancel).not.toHaveBeenCalled();
  });

  it('discards: cancels the adapter and calls onCancel', async () => {
    const { adapter, cancel } = fakeAdapter();
    const onCancel = vi.fn();
    render(<VoiceRecorder adapter={adapter} onRecorded={vi.fn()} onCancel={onCancel} />);
    await userEvent.click(screen.getByRole('button', { name: t('ui.chat.recorder.record') }));
    await userEvent.click(await screen.findByRole('button', { name: t('ui.chat.recorder.cancel') }));
    expect(cancel).toHaveBeenCalledOnce();
    expect(onCancel).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: t('ui.chat.recorder.record') })).toHaveFocus();
  });

  it('says so calmly when the microphone is refused, and stays usable', async () => {
    resetAnnouncerForTests();
    const listener = vi.fn();
    const off = subscribeAnnouncements(listener);
    render(<VoiceRecorder adapter={fakeAdapter({ refuse: true }).adapter} onRecorded={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: t('ui.chat.recorder.record') }));
    expect(await screen.findByText(t('ui.chat.recorder.failed'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('ui.chat.recorder.record') })).toBeEnabled();
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ message: t('ui.chat.recorder.failed') }));
    off();
  });

  it('cancels the capture when it unmounts mid-recording', async () => {
    const { adapter, cancel } = fakeAdapter();
    const { unmount } = render(<VoiceRecorder adapter={adapter} onRecorded={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: t('ui.chat.recorder.record') }));
    await screen.findByRole('button', { name: t('ui.chat.recorder.stop') });
    act(() => {
      unmount();
    });
    expect(cancel).toHaveBeenCalledOnce();
  });
});
