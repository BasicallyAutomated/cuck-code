/**
 * VoiceStage — the full-screen voice conversation (props and when to use it: ../../types.ts), composed of library
 * parts: a CoverSurface (calm tone; its Close ends the conversation too) holding, top to bottom, the VoiceSwell and
 * VoiceStatus, the VoiceTranscript (it takes the free height and scrolls), the `notice`, the `controls` and
 * `playback` slots, and End (secondary: the surface's one accent is the swell while it speaks).
 */
import { t } from '../../adapters/strings.ts';
import { Button } from '../../Button/Button.tsx';
import { CoverSurface } from '../../CoverSurface/CoverSurface.tsx';
import type { VoiceStageProps } from '../../types.ts';
import { VoiceStatus } from '../VoiceStatus/VoiceStatus.tsx';
import { VoiceSwell } from '../VoiceSwell/VoiceSwell.tsx';
import { VoiceTranscript } from '../VoiceTranscript/VoiceTranscript.tsx';
import styles from './VoiceStage.module.css';

export function VoiceStage({
  open,
  onEnd,
  title,
  activity,
  level,
  statusLabel,
  hint,
  turns,
  transcriptLabel,
  transcriptEmpty,
  controls,
  playback,
  notice,
  endLabel,
}: VoiceStageProps) {
  return (
    <CoverSurface
      open={open}
      onOpenChange={(next) => {
        if (!next) onEnd();
      }}
      title={title}
      tone="calm"
      closeLabel={endLabel ?? t('ui.voice.end')}
      footer={
        <Button variant="secondary" icon="callEnd" onClick={onEnd}>
          {endLabel ?? t('ui.voice.end')}
        </Button>
      }
    >
      <div className={styles['stage']} data-ui="voice-stage">
        <div className={styles['focus']}>
          <VoiceSwell activity={activity} {...(level === undefined ? {} : { level })} />
          <VoiceStatus
            activity={activity}
            {...(statusLabel === undefined ? {} : { label: statusLabel })}
            {...(hint === undefined ? {} : { hint })}
          />
        </div>
        <div className={styles['transcript']}>
          <VoiceTranscript
            label={transcriptLabel}
            turns={turns}
            {...(transcriptEmpty === undefined ? {} : { empty: transcriptEmpty })}
          />
        </div>
        {notice === undefined ? null : <div className={styles['notice']}>{notice}</div>}
        <div className={styles['controls']}>{controls}</div>
        {playback === undefined ? null : <div className={styles['playback']}>{playback}</div>}
      </div>
    </CoverSurface>
  );
}
