/**
 * SpeechControls — how spoken replies play (props and when to use it: ../../types.ts): a group named "Playback" with
 * Pause/Resume (one IconButton whose name follows the state, so focus stays), the speed and, with `voices`, the
 * voice, both Selects with visible labels.
 */
import { useId } from 'react';
import { t } from '../../adapters/strings.ts';
import { IconButton } from '../../IconButton/IconButton.tsx';
import { Select } from '../../Select/Select.tsx';
import { formatCount } from '../../Chat/format.ts';
import type { SpeechControlsProps } from '../../types.ts';
import styles from './SpeechControls.module.css';

const DEFAULT_RATES = [0.75, 1, 1.25, 1.5] as const;

export function SpeechControls({
  paused,
  onPausedChange,
  rate,
  rates = DEFAULT_RATES,
  onRateChange,
  voices,
  voice,
  onVoiceChange,
  idle = false,
}: SpeechControlsProps) {
  const id = useId();
  const rateOptions = rates.map((value) => ({
    value: String(value),
    label: t('ui.voice.rate', { rate: formatCount(value) }),
  }));
  return (
    <div role="group" aria-label={t('ui.voice.playback')} className={styles['controls']} data-ui="speech-controls">
      <IconButton
        icon={paused ? 'play' : 'pause'}
        label={paused ? t('ui.voice.resume') : t('ui.voice.pause')}
        variant="secondary"
        pressed={paused}
        disabled={idle && !paused}
        onClick={() => {
          onPausedChange(!paused);
        }}
      />
      <div className={styles['field']}>
        <Select
          id={`${id}-rate`}
          label={t('ui.voice.speed')}
          value={String(rate)}
          options={rateOptions}
          onChange={(value) => {
            onRateChange(Number(value));
          }}
        />
      </div>
      {voices !== undefined && voices.length > 0 && onVoiceChange !== undefined ? (
        <div className={styles['field']}>
          <Select
            id={`${id}-voice`}
            label={t('ui.voice.voice')}
            value={voice ?? voices[0]?.id ?? ''}
            options={voices.map((option) => ({ value: option.id, label: option.label }))}
            onChange={onVoiceChange}
          />
        </div>
      ) : null}
    </div>
  );
}
