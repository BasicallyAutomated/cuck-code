/**
 * CallLogEntry — a call in a conversation's history (props and when to use it: ../../types.ts): an icon for the
 * kind and the outcome (a missed incoming call in the danger ink, the words say it too), the words ("Video call ·
 * 4:12", "Missed audio call", "Call in progress") and an optional small Button (Call back, Join).
 */
import { t } from '../../adapters/strings.ts';
import type { CopyText } from '../../strings/copy-text.ts';
import { Button } from '../../Button/Button.tsx';
import { formatClock } from '../../Chat/format.ts';
import { Icon } from '../../Icon/Icon.tsx';
import { cx } from '../../lib/cx.ts';
import type { CallLogEntryProps, IconName } from '../../types.ts';
import styles from './CallLogEntry.module.css';

const MS_PER_SECOND = 1000;

function wordsFor({
  media,
  outcome,
  durationMs,
}: Pick<CallLogEntryProps, 'media' | 'outcome' | 'durationMs'>): CopyText {
  const video = media === 'video';
  switch (outcome) {
    case 'ongoing':
      return t('ui.call.log.ongoing');
    case 'missed':
      return video ? t('ui.call.log.missedVideo') : t('ui.call.log.missedAudio');
    case 'declined':
      return video ? t('ui.call.log.declinedVideo') : t('ui.call.log.declinedAudio');
    case 'cancelled':
      return video ? t('ui.call.log.cancelledVideo') : t('ui.call.log.cancelledAudio');
    case 'completed': {
      const kind = video ? t('ui.call.log.video') : t('ui.call.log.audio');
      return durationMs === undefined
        ? kind
        : t('ui.call.log.withLength', { kind, length: formatClock(durationMs / MS_PER_SECOND) });
    }
  }
}

function iconFor(media: CallLogEntryProps['media'], outcome: CallLogEntryProps['outcome']): IconName {
  if (outcome === 'missed') return 'callMissed';
  if (outcome === 'declined' || outcome === 'cancelled') return 'callEnd';
  return media === 'video' ? 'video' : 'phone';
}

export function CallLogEntry({ media, outcome, direction, durationMs, action }: CallLogEntryProps) {
  const alert = outcome === 'missed' && direction === 'incoming';
  return (
    <div className={cx(styles['entry'], alert && styles['alert'])} data-ui="call-log-entry" data-outcome={outcome}>
      <span className={styles['icon']}>
        <Icon name={iconFor(media, outcome)} size="sm" />
      </span>
      <span className={styles['words']}>
        {wordsFor({ media, outcome, ...(durationMs === undefined ? {} : { durationMs }) })}
      </span>
      {action === undefined ? null : (
        <Button
          size="sm"
          variant="secondary"
          {...(action.icon === undefined ? {} : { icon: action.icon })}
          onClick={action.onPress}
        >
          {action.label}
        </Button>
      )}
    </div>
  );
}
