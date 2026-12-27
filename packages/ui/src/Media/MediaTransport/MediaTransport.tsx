/**
 * MediaTransport — a player's playback row (props and when to use it: ../../types.ts), shared by AudioPlayer and
 * VideoPlayer:
 *
 *  - Play/Pause: one IconButton whose name follows the state (the element stays, so focus never drops);
 *  - the position: a Base UI Slider (role slider: arrow keys step a second, Page Up/Down ten, Home/End to the ends;
 *    its value reads "0:12 of 0:45"), drawn as the waveform when `peaks` are given (decorative bars, the played
 *    part in the accent ink) or as a plain track;
 *  - the elapsed and total time; the speed, a button named with the rate it shows; then the `extra` slot.
 *
 * Its root takes no box of its own (`display: contents`): the player around it lays the controls out in its row.
 */
import { Slider } from '@base-ui/react/slider';
import type { CSSProperties } from 'react';
import { useCopy } from '../../adapters/strings.ts';
import { formatClock, formatCount } from '../../Chat/format.ts';
import { IconButton } from '../../IconButton/IconButton.tsx';
import { cx } from '../../lib/cx.ts';
import { Pressable } from '../../primitives/Pressable.tsx';
import type { MediaTransportProps } from '../../types.ts';
import styles from './MediaTransport.module.css';

export function MediaTransport({
  playing,
  onToggle,
  position,
  duration,
  onSeek,
  rate,
  onRateCycle,
  peaks,
  extra,
}: MediaTransportProps) {
  const t = useCopy();
  const max = duration > 0 ? duration : 1;
  const progress = Math.min(position / max, 1);
  const clock = { current: formatClock(position), total: formatClock(duration) };
  const rateText = formatCount(rate);
  return (
    <div className={styles['transport']} data-ui="media-transport">
      <IconButton
        icon={playing ? 'pause' : 'play'}
        label={playing ? t('ui.chat.audio.pause') : t('ui.chat.audio.play')}
        variant="secondary"
        onClick={onToggle}
      />
      <Slider.Root
        value={position}
        min={0}
        max={max}
        step={1}
        onValueChange={(value) => {
          onSeek(value);
        }}
        className={styles['slider']}
      >
        <Slider.Control className={styles['control']}>
          <Slider.Track className={cx(styles['track'], peaks !== undefined && styles['waveform'])}>
            {peaks === undefined ? (
              <Slider.Indicator className={styles['indicator']} />
            ) : (
              <span className={styles['peaks']} aria-hidden="true">
                {peaks.map((peak, index) => (
                  <span
                    // Peaks are positions along the file: the index is their identity.
                    key={index}
                    className={cx(styles['peak'], (index + 0.5) / peaks.length <= progress && styles['played'])}
                    style={{ '--_peak': String(Math.min(Math.max(peak, 0.08), 1)) } as CSSProperties}
                  />
                ))}
              </span>
            )}
            <Slider.Thumb
              className={styles['thumb']}
              aria-label={t('ui.chat.audio.position')}
              getAriaValueText={() => t('ui.chat.audio.positionValue', clock)}
            />
          </Slider.Track>
        </Slider.Control>
      </Slider.Root>
      <span className={styles['time']}>{t('ui.chat.audio.time', clock)}</span>
      <Pressable
        appearance="ghost"
        className={styles['rate']}
        aria-label={t('ui.chat.audio.speed', { rate: rateText })}
        onClick={onRateCycle}
      >
        {t('ui.chat.audio.rate', { rate: rateText })}
      </Pressable>
      {extra}
    </div>
  );
}
