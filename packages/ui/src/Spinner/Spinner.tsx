/**
 * Spinner — indeterminate progress. With `label` it is a polite status (the name is announced); without one
 * it is decorative, for regions that already expose `aria-busy` and a name. Reduced motion zeroes the
 * duration tokens, so it stops spinning and stays a static ring.
 */
import type { SpinnerProps } from '../types.ts';
import { cx } from '../lib/cx.ts';
import hidden from '../primitives/visually-hidden.module.css';
import styles from './Spinner.module.css';

export function Spinner({ size = 'md', label }: SpinnerProps) {
  const ring = <span className={cx(styles['ring'], styles[size])} aria-hidden="true" />;
  if (label === undefined) return ring;
  return (
    <span role="status" className={styles['status']}>
      {ring}
      <span className={hidden['visually-hidden']}>{label}</span>
    </span>
  );
}
