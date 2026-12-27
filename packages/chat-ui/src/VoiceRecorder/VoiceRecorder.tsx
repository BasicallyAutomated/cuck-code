/**
 * VoiceRecorder — record a voice message through the injected adapter (props, the adapter's contract and when to
 * use it: ../../types.ts).
 *
 *  - Idle: one button, "Record a voice message". While the microphone starts, "Starting the microphone…" beside it.
 *  - Recording: Discard, a still dot with "Recording" and the elapsed time, a level meter (decorative: it follows
 *    `adapter.level()` once per animation frame through a CSS property, never a React render), and Stop (keeps the
 *    recording and hands it to `onRecorded`). It stops by itself at `maxDurationMs`.
 *  - A refused microphone: a calm message under the button, which stays usable.
 *
 * Focus moves with the controls: to Stop when recording starts, back to Record when it ends. The start, the end and a
 * discard are announced. Unmounting while recording cancels the capture.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useCopy } from '@cuckcode/ui/internal/adapters/strings.ts';
import type { VoiceRecorderProps } from '@cuckcode/ui/internal/types.ts';
import { useAnnounce } from '@cuckcode/ui/internal/Announcer/useAnnounce.ts';
import { IconButton } from '@cuckcode/ui/internal/IconButton/IconButton.tsx';
import { formatClock } from '@cuckcode/ui/internal/Chat/format.ts';
import styles from './VoiceRecorder.module.css';

type Phase = 'idle' | 'starting' | 'recording' | 'stopping' | 'failed';

const DEFAULT_MAX_MS = 5 * 60_000;
const MS_PER_SECOND = 1000;

export function VoiceRecorder({ adapter, onRecorded, onCancel, maxDurationMs = DEFAULT_MAX_MS }: VoiceRecorderProps) {
  const t = useCopy();
  const announce = useAnnounce();
  const [phase, setPhase] = useState<Phase>('idle');
  const [elapsed, setElapsed] = useState(0);
  const startedAt = useRef(0);
  const meter = useRef<HTMLSpanElement>(null);
  const recordButton = useRef<HTMLButtonElement>(null);
  const stopButton = useRef<HTMLButtonElement>(null);
  /** Where focus should go after the next phase change (only when the user's focus was on our controls). */
  const pendingFocus = useRef<'record' | 'stop' | null>(null);
  const live = useRef(true);
  const recording = phase === 'recording' || phase === 'stopping';

  const start = async () => {
    if (phase === 'starting' || recording) return;
    setPhase('starting');
    try {
      await adapter.start();
    } catch {
      if (!live.current) return;
      setPhase('failed');
      announce(t('ui.chat.recorder.failed'));
      return;
    }
    if (!live.current) return;
    startedAt.current = performance.now();
    setElapsed(0);
    pendingFocus.current = document.activeElement === recordButton.current ? 'stop' : null;
    setPhase('recording');
    announce(t('ui.chat.recorder.started'));
  };

  const stop = useCallback(async () => {
    setPhase('stopping');
    const recording = await adapter.stop();
    if (!live.current) return;
    pendingFocus.current = document.activeElement === stopButton.current ? 'record' : null;
    setPhase('idle');
    announce(t('ui.chat.recorder.stopped'));
    onRecorded(recording);
  }, [adapter, announce, onRecorded, t]);

  const discard = () => {
    adapter.cancel();
    pendingFocus.current = 'record';
    setPhase('idle');
    announce(t('ui.chat.recorder.discarded'));
    onCancel?.();
  };

  // Focus follows the controls it was on (the old control is gone after the swap).
  useEffect(() => {
    const target = pendingFocus.current;
    pendingFocus.current = null;
    if (target === 'stop') stopButton.current?.focus();
    if (target === 'record') recordButton.current?.focus();
  }, [phase]);

  // While recording: the level meter and the clock, once per frame; the cap stops it.
  useEffect(() => {
    if (phase !== 'recording') return undefined;
    let frame = 0;
    const tick = () => {
      const level = Math.min(Math.max(adapter.level(), 0), 1);
      meter.current?.style.setProperty('--_level', String(level));
      const ms = performance.now() - startedAt.current;
      setElapsed(Math.floor(ms / MS_PER_SECOND));
      if (ms >= maxDurationMs) {
        void stop();
        return;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [phase, adapter, maxDurationMs, stop]);

  // Leaving while recording drops the capture.
  const phaseRef = useRef(phase);
  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      if (phaseRef.current === 'recording' || phaseRef.current === 'starting') adapter.cancel();
    };
  }, [adapter]);

  if (!recording) {
    return (
      <div className={styles['recorder']} data-ui="voice-recorder">
        <IconButton
          ref={recordButton}
          icon="mic"
          label={t('ui.chat.recorder.record')}
          onClick={() => {
            void start();
          }}
        />
        {phase === 'starting' ? <span className={styles['note']}>{t('ui.chat.recorder.starting')}</span> : null}
        {phase === 'failed' ? <span className={styles['note']}>{t('ui.chat.recorder.failed')}</span> : null}
      </div>
    );
  }

  return (
    <div className={styles['recorder']} data-ui="voice-recorder">
      <IconButton icon="trash" label={t('ui.chat.recorder.cancel')} onClick={discard} />
      <span className={styles['status']}>
        <span className={styles['dot']} aria-hidden="true" />
        <span>{t('ui.chat.recorder.recording')}</span>
        <span className={styles['clock']}>{formatClock(elapsed)}</span>
      </span>
      <span ref={meter} className={styles['meter']} aria-hidden="true">
        <span className={styles['level']} />
      </span>
      <IconButton
        ref={stopButton}
        icon="stop"
        variant="secondary"
        label={t('ui.chat.recorder.stop')}
        disabled={phase === 'stopping'}
        onClick={() => {
          void stop();
        }}
      />
    </div>
  );
}
