/**
 * ElapsedTime — a running duration (props and when to use it: ../../types.ts): `role="timer"` named by `label`, its
 * text the media clock ("4:12") re-rendered once a second on the second boundary. Timers are not live regions by
 * default, so screen readers read it on demand, never on every tick.
 */
import { useEffect, useState } from 'react';
import { formatClock } from '../../Chat/format.ts';
import type { ElapsedTimeProps } from '../../types.ts';
import styles from './ElapsedTime.module.css';

const SECOND = 1000;

export function ElapsedTime({ since, label, now = Date.now }: ElapsedTimeProps) {
  const [elapsed, setElapsed] = useState(() => Math.max(0, now() - since));
  useEffect(() => {
    let timer = 0;
    const tick = (): void => {
      const value = Math.max(0, now() - since);
      setElapsed(value);
      timer = window.setTimeout(tick, SECOND - (value % SECOND));
    };
    tick();
    return () => {
      window.clearTimeout(timer);
    };
  }, [since, now]);
  return (
    <span role="timer" aria-label={label} className={styles['time']} data-ui="elapsed-time">
      {formatClock(elapsed / SECOND)}
    </span>
  );
}
