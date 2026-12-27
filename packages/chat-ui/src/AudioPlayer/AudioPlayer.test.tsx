import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { AudioPlayer } from './AudioPlayer.tsx';

afterEach(cleanup);

// jsdom implements no media playback: play/pause flip `paused` and fire the events a browser would.
beforeEach(() => {
  let paused = true;
  vi.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockImplementation(() => paused);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
    paused = false;
    this.dispatchEvent(new Event('play'));
    return Promise.resolve();
  });
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
    paused = true;
    this.dispatchEvent(new Event('pause'));
  });
  return () => {
    vi.restoreAllMocks();
  };
});

const label = t('gallery.chatKit.audioLabel');

describe('AudioPlayer', () => {
  it('is a named group: play/pause on one button, a position slider, the time and the speed', async () => {
    const { container } = render(<AudioPlayer src="blob:sample" label={label} duration={45} />);
    expect(screen.getByRole('group', { name: label })).toBeInTheDocument();
    const play = screen.getByRole('button', { name: t('ui.chat.audio.play') });
    await userEvent.click(play);
    expect(play).toHaveAccessibleName(t('ui.chat.audio.pause'));
    await userEvent.click(play);
    expect(play).toHaveAccessibleName(t('ui.chat.audio.play'));
    const slider = screen.getByRole('slider', { name: t('ui.chat.audio.position') });
    expect(slider).toHaveAttribute(
      'aria-valuetext',
      t('ui.chat.audio.positionValue', { current: '0:00', total: '0:45' }),
    );
    expect(screen.getByText(t('ui.chat.audio.time', { current: '0:00', total: '0:45' }))).toBeInTheDocument();
    const audio = container.querySelector('audio');
    if (audio === null) throw new Error('no audio');
    Object.defineProperty(audio, 'currentTime', { value: 12, configurable: true, writable: true });
    fireEvent.timeUpdate(audio);
    expect(screen.getByText(t('ui.chat.audio.time', { current: '0:12', total: '0:45' }))).toBeInTheDocument();
  });

  it('cycles the speed 1×, 1.5×, 2×, naming the rate it shows', async () => {
    render(<AudioPlayer src="blob:sample" label={label} />);
    const speed = screen.getByRole('button', { name: t('ui.chat.audio.speed', { rate: '1' }) });
    expect(speed).toHaveTextContent(t('ui.chat.audio.rate', { rate: '1' }));
    await userEvent.click(speed);
    expect(speed).toHaveAccessibleName(t('ui.chat.audio.speed', { rate: '1.5' }));
    await userEvent.click(speed);
    await userEvent.click(speed);
    expect(speed).toHaveAccessibleName(t('ui.chat.audio.speed', { rate: '1' }));
  });

  it('draws peaks as a decorative waveform', () => {
    const { container } = render(<AudioPlayer src="blob:sample" label={label} duration={10} peaks={[0.2, 0.8, 0.5]} />);
    const waveform = container.querySelector('[aria-hidden="true"]:not(svg)');
    expect(waveform?.children).toHaveLength(3);
  });
});
