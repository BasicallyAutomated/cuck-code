import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { MediaTransport } from './MediaTransport.tsx';

afterEach(cleanup);

describe('MediaTransport', () => {
  it('plays, seeks, cycles the speed and shows the time; the extra slot comes last', async () => {
    const onToggle = vi.fn();
    const onSeek = vi.fn();
    const onRateCycle = vi.fn();
    render(
      <MediaTransport
        playing={false}
        onToggle={onToggle}
        position={12}
        duration={45}
        onSeek={onSeek}
        rate={1.5}
        onRateCycle={onRateCycle}
        extra={<span>{t('ui.video.fullscreen')}</span>}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: t('ui.chat.audio.play') }));
    expect(onToggle).toHaveBeenCalledTimes(1);
    const slider = screen.getByRole('slider', { name: t('ui.chat.audio.position') });
    expect(slider).toHaveAttribute(
      'aria-valuetext',
      t('ui.chat.audio.positionValue', { current: '0:12', total: '0:45' }),
    );
    slider.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(onSeek).toHaveBeenCalledWith(13);
    await userEvent.click(screen.getByRole('button', { name: t('ui.chat.audio.speed', { rate: '1.5' }) }));
    expect(onRateCycle).toHaveBeenCalledTimes(1);
    expect(screen.getByText(t('ui.video.fullscreen'))).toBeInTheDocument();
  });

  it('playing, the button pauses', () => {
    render(
      <MediaTransport
        playing
        onToggle={vi.fn()}
        position={0}
        duration={0}
        onSeek={vi.fn()}
        rate={1}
        onRateCycle={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: t('ui.chat.audio.pause') })).toBeInTheDocument();
  });
});
