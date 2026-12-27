/**
 * VoiceStatus — the voice conversation's state in words (props and when to use it: ../../types.ts): the activity's
 * catalog word (or `label`) as a prominent line and `hint` under it. Each change of the line is announced politely,
 * once (the first state is not: the surface opening says it).
 */
import { useEffect, useRef } from 'react';
import { t } from '../../adapters/strings.ts';
import { useAnnounce } from '../../Announcer/useAnnounce.ts';
import type { VoiceStatusProps } from '../../types.ts';
import styles from './VoiceStatus.module.css';

export function VoiceStatus({ activity, label, hint }: VoiceStatusProps) {
  const announce = useAnnounce();
  const words = label ?? t(`ui.voice.activity.${activity}`);
  const previous = useRef(words);
  useEffect(() => {
    if (previous.current === words) return;
    previous.current = words;
    announce(words);
  }, [announce, words]);
  return (
    <div className={styles['status']} data-ui="voice-status" data-activity={activity}>
      <p className={styles['state']}>{words}</p>
      {hint === undefined ? null : <p className={styles['hint']}>{hint}</p>}
    </div>
  );
}
