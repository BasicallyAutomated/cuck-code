import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { SpeechControls } from './SpeechControls.tsx';

afterEach(cleanup);

const VOICES = [
  {
    id: 'a',
    label: t('gallery.voiceMode.speechControls.voiceName', { name: t('gallery.voiceMode.speechControls.voiceA') }),
  },
  {
    id: 'b',
    label: t('gallery.voiceMode.speechControls.voiceName', { name: t('gallery.voiceMode.speechControls.voiceB') }),
  },
];

describe('SpeechControls', () => {
  it('pauses and resumes, changes the speed and the voice', async () => {
    const onPausedChange = vi.fn();
    const onRateChange = vi.fn();
    const onVoiceChange = vi.fn();
    render(
      <SpeechControls
        paused={false}
        onPausedChange={onPausedChange}
        rate={1}
        onRateChange={onRateChange}
        voices={VOICES}
        voice="a"
        onVoiceChange={onVoiceChange}
      />,
    );
    expect(screen.getByRole('group', { name: t('ui.voice.playback') })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t('ui.voice.pause') }));
    expect(onPausedChange).toHaveBeenCalledWith(true);
    await userEvent.selectOptions(screen.getByLabelText(t('ui.voice.speed')), '1.25');
    expect(onRateChange).toHaveBeenCalledWith(1.25);
    await userEvent.selectOptions(screen.getByLabelText(t('ui.voice.voice')), 'b');
    expect(onVoiceChange).toHaveBeenCalledWith('b');
  });

  it('paused, the button resumes; without voices there is no voice field', () => {
    render(<SpeechControls paused onPausedChange={vi.fn()} rate={1} onRateChange={vi.fn()} />);
    expect(screen.getByRole('button', { name: t('ui.voice.resume') })).toBeInTheDocument();
    expect(screen.queryByLabelText(t('ui.voice.voice'))).toBeNull();
  });
});
