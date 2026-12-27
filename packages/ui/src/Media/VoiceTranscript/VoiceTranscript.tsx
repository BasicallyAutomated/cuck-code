/**
 * VoiceTranscript — the words of a voice conversation (props and when to use it: ../../types.ts). A focusable
 * region named by `label` that scrolls inside itself and keeps the newest turn in view while the reader is at the
 * bottom (scrolling up stops that until they come back). Each turn: who spoke, then the words; a streaming turn
 * carries the compact swell, an interrupted one the word "Interrupted". Not a live region: a finished assistant turn
 * is announced once ("Assistant said: …"), the user's own words never.
 */
import { useEffect, useLayoutEffect, useRef } from 'react';
import { t } from '../../adapters/strings.ts';
import { useAnnounce } from '../../Announcer/useAnnounce.ts';
import { ScrollBase } from '../../primitives/ScrollBase.tsx';
import { SwellIndicator } from '../../SwellIndicator/SwellIndicator.tsx';
import { cx } from '../../lib/cx.ts';
import type { VoiceTranscriptProps } from '../../types.ts';
import styles from './VoiceTranscript.module.css';

/** Within this many pixels of the bottom counts as "at the bottom" (following). */
const FOLLOW_SLACK = 24;

export function VoiceTranscript({ label, turns, empty, userName, assistantName }: VoiceTranscriptProps) {
  const announce = useAnnounce();
  const scroller = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const announced = useRef(new Set<string>());
  const you = userName ?? t('ui.voice.you');
  const assistant = assistantName ?? t('ui.voice.assistant');

  useLayoutEffect(() => {
    const element = scroller.current;
    if (element !== null && following.current) element.scrollTop = element.scrollHeight;
  }, [turns]);

  useEffect(() => {
    for (const turn of turns) {
      if (turn.speaker !== 'assistant' || turn.streaming === true || announced.current.has(turn.id)) continue;
      announced.current.add(turn.id);
      if (turn.text !== '') announce(t('ui.voice.said', { name: assistant, text: turn.text }));
    }
  }, [announce, assistant, turns]);

  return (
    <ScrollBase
      ref={scroller}
      // A scrolling region with no focusable content of its own: a named region keyboard users scroll from.
      regionLabel={label}
      className={styles['transcript']}
      data-ui="voice-transcript"
      onScroll={(event) => {
        const element = event.currentTarget;
        following.current = element.scrollHeight - element.scrollTop - element.clientHeight <= FOLLOW_SLACK;
      }}
    >
      {turns.length === 0 ? (
        empty === undefined ? null : (
          <p className={styles['empty']}>{empty}</p>
        )
      ) : (
        <ol className={styles['turns']}>
          {turns.map((turn) => (
            <li key={turn.id} className={cx(styles['turn'], styles[turn.speaker])}>
              <span className={styles['speaker']}>{turn.speaker === 'user' ? you : assistant}</span>
              <p className={styles['text']}>
                {turn.text}
                {turn.streaming === true ? (
                  <span className={styles['swell']}>
                    <SwellIndicator compact />
                  </span>
                ) : null}
              </p>
              {turn.interrupted === true ? (
                <span className={styles['interrupted']}>{t('ui.voice.interrupted')}</span>
              ) : null}
            </li>
          ))}
        </ol>
      )}
    </ScrollBase>
  );
}
