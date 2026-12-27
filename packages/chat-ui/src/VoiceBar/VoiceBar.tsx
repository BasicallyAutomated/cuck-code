/**
 * VoiceBar — above a chat's composer while the person talks instead of typing (props and when to use it:
 * ../../types.ts). One strip, the same in every chat (the Code tab's desk, its phone and projectless chats):
 *
 *  - the mark: a microphone in a soft accent disc (filled while listening);
 *  - where the turn is, in the caller's words (`status`, a polite status region), or the last turn's `problem` in the
 *    warning ink; while listening, the clock (tabular figures) and the level meter, drawn once per animation frame
 *    through a CSS property, never a React render;
 *  - the one action the phase needs: Send while listening, Stop reading while a reply is read, Talk between turns;
 *    Cancel while a turn is open;
 *  - the read-aloud toggle (a pressed icon button, absent where the device cannot speak) and Close.
 *
 * On a narrow screen the words take the first line and the controls wrap under them. Focus goes to Send when
 * listening starts from inside the bar, and back to Talk when the turn ends there.
 */
import { useEffect, useRef, useState } from 'react';
import type { VoiceBarProps } from '@cuckcode/ui/internal/types.ts';
import { Button } from '@cuckcode/ui/internal/Button/Button.tsx';
import { Icon } from '@cuckcode/ui/internal/Icon/Icon.tsx';
import { IconButton } from '@cuckcode/ui/internal/IconButton/IconButton.tsx';
import { Spinner } from '@cuckcode/ui/internal/Spinner/Spinner.tsx';
import { formatClock } from '@cuckcode/ui/internal/Chat/format.ts';
import { cx } from '@cuckcode/ui/internal/lib/cx.ts';
import styles from './VoiceBar.module.css';

const MS_PER_SECOND = 1000;

export function VoiceBar({
  phase,
  label,
  status,
  problem = null,
  startedAt = null,
  level,
  sendLabel,
  onSend,
  cancelLabel,
  onCancel,
  talkLabel,
  onTalk,
  stopReadingLabel,
  onStopReading,
  readAloud,
  closeLabel,
  onClose,
}: VoiceBarProps) {
  const listening = phase === 'listening';
  const open = phase === 'starting' || listening || phase === 'transcribing';
  const [elapsed, setElapsed] = useState(0);
  const meter = useRef<HTMLSpanElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const sendButton = useRef<HTMLButtonElement>(null);
  const talkButton = useRef<HTMLButtonElement>(null);

  // While listening: the clock and the level, once per frame.
  useEffect(() => {
    if (!listening) return undefined;
    let frame = 0;
    const tick = () => {
      if (startedAt !== null) setElapsed(Math.max(0, Math.floor((Date.now() - startedAt) / MS_PER_SECOND)));
      meter.current?.style.setProperty('--_level', String(Math.min(Math.max(level?.() ?? 0, 0), 1)));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [listening, startedAt, level]);

  // Focus follows the action when it was inside the bar (the old control is gone after the swap).
  const focusWasInside = useRef(false);
  useEffect(() => {
    if (!focusWasInside.current) return;
    focusWasInside.current = false;
    if (listening) sendButton.current?.focus();
    else if (phase === 'ready' || phase === 'waiting') talkButton.current?.focus();
  }, [listening, phase]);
  const remember = () => {
    focusWasInside.current = bar.current?.contains(document.activeElement) === true;
  };

  return (
    <div ref={bar} role="group" aria-label={label} className={styles['bar']} data-ui="voice-bar" data-phase={phase}>
      <span className={cx(styles['mark'], listening && styles['live'])} aria-hidden="true">
        <Icon name="mic" size="sm" />
      </span>
      <span className={styles['words']}>
        {phase === 'transcribing' || phase === 'starting' ? <Spinner size="sm" /> : null}
        <span role="status" className={cx(styles['status'], problem !== null && styles['problem'])}>
          {problem ?? status}
        </span>
        {listening ? (
          <>
            <span className={styles['clock']}>{formatClock(elapsed)}</span>
            <span ref={meter} className={styles['meter']} aria-hidden="true">
              <span className={styles['level']} />
            </span>
          </>
        ) : null}
      </span>
      <span className={styles['controls']}>
        {open ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              remember();
              onCancel();
            }}
          >
            {cancelLabel}
          </Button>
        ) : null}
        {listening ? (
          <Button
            ref={sendButton}
            size="sm"
            variant="primary"
            icon="send"
            onClick={() => {
              remember();
              onSend();
            }}
          >
            {sendLabel}
          </Button>
        ) : null}
        {phase === 'speaking' ? (
          <Button size="sm" variant="secondary" icon="stop" onClick={onStopReading}>
            {stopReadingLabel}
          </Button>
        ) : null}
        {phase === 'ready' || phase === 'waiting' ? (
          <Button
            ref={talkButton}
            size="sm"
            variant={phase === 'ready' ? 'primary' : 'secondary'}
            icon="mic"
            onClick={() => {
              remember();
              onTalk();
            }}
          >
            {talkLabel}
          </Button>
        ) : null}
        {readAloud === undefined ? null : (
          <IconButton
            size="sm"
            variant="ghost"
            icon={readAloud.on ? 'volume' : 'volumeOff'}
            label={readAloud.label}
            pressed={readAloud.on}
            onClick={() => {
              readAloud.onChange(!readAloud.on);
            }}
          />
        )}
        <IconButton size="sm" variant="ghost" icon="close" label={closeLabel} onClick={onClose} />
      </span>
    </div>
  );
}
