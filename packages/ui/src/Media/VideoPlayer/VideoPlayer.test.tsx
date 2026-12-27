import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { VideoPlayer } from './VideoPlayer.tsx';

afterEach(cleanup);

const LABEL = t('gallery.chatKit.videoPlayer.label');

describe('VideoPlayer', () => {
  it('a named group with the transport and a captions toggle that starts on', async () => {
    const { container } = render(
      <VideoPlayer
        src="blob:video"
        label={LABEL}
        duration={3}
        captions={[{ src: 'blob:vtt', language: 'en', label: t('gallery.chatKit.videoPlayer.captionsLanguage') }]}
      />,
    );
    expect(screen.getByRole('group', { name: LABEL })).toBeInTheDocument();
    expect(container.querySelector('video')).toHaveAttribute('aria-hidden', 'true');
    expect(container.querySelector('track')).toHaveAttribute('srclang', 'en');
    expect(screen.getByRole('button', { name: t('ui.chat.audio.play') })).toBeInTheDocument();
    const toggle = screen.getByRole('button', { name: t('ui.video.captionsOff') });
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(toggle);
    expect(screen.getByRole('button', { name: t('ui.video.captionsOn') })).toHaveAttribute('aria-pressed', 'false');
  });

  it('without captions there is no toggle', () => {
    render(<VideoPlayer src="blob:video" label={LABEL} />);
    expect(screen.queryByRole('button', { name: t('ui.video.captionsOn') })).toBeNull();
    expect(screen.queryByRole('button', { name: t('ui.video.captionsOff') })).toBeNull();
  });
});
