/**
 * UsageRing — a ring gauge: a track and an arc for value/max, drawn in viewBox units (the ring scales with its box,
 * sized by tokens). An ARIA meter whose value text is `label`. Without `tone`, the share picks it: warning from
 * WARN_AT, danger from DANGER_AT. Forced colours draw the arc in the text ink.
 */
import type { UsageRingProps } from '../types.ts';
import { usageTone } from './usage.ts';
import { cx } from '../lib/cx.ts';
import styles from './UsageRing.module.css';

/** A circle whose circumference is 100 viewBox units, so the arc's dash is the percentage. */
const RADIUS = 15.9155;
const CENTER = 18;
const STROKE = 4;

export function UsageRing({ value, max, label, size = 'sm', tone, decorative = false }: UsageRingProps) {
  const share = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  const ink = tone ?? usageTone(share);
  return (
    <span
      {...(decorative
        ? { 'aria-hidden': true }
        : {
            role: 'meter',
            'aria-label': label,
            'aria-valuemin': 0,
            'aria-valuemax': max,
            'aria-valuenow': Math.min(max, Math.max(0, value)),
            'aria-valuetext': label,
          })}
      className={cx(styles['usage-ring'], styles[size], styles[ink])}
      data-ui="usage-ring"
    >
      <svg viewBox="0 0 36 36" className={styles['svg']} aria-hidden="true" focusable="false" data-ui="usage-ring-svg">
        <circle className={styles['track']} cx={CENTER} cy={CENTER} r={RADIUS} fill="none" strokeWidth={STROKE} />
        <circle
          className={styles['arc']}
          cx={CENTER}
          cy={CENTER}
          r={RADIUS}
          fill="none"
          strokeWidth={STROKE}
          strokeLinecap="round"
          pathLength={100}
          strokeDasharray={`${String(share * 100)} 100`}
          transform={`rotate(-90 ${String(CENTER)} ${String(CENTER)})`}
        />
      </svg>
    </span>
  );
}
