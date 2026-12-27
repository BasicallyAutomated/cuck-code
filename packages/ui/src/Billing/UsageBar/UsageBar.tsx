/**
 * UsageBar — a `meter` (role, value, value text) drawn as the library's rounded track, filled to the used share in
 * the level's colour: accent while ok, warning, danger once reached. Unlimited: an empty track.
 */
import type { UsageBarProps } from '../../types.ts';
import { formatValue } from '../../Chart/format.ts';
import { cx } from '../../lib/cx.ts';
import { usageLevel } from '../format.ts';
import styles from './UsageBar.module.css';

export function UsageBar({ label, used, limit, valueText, level }: UsageBarProps) {
  const fraction = limit === null || limit <= 0 ? 0 : Math.min(1, Math.max(0, used / limit));
  const shown = level ?? usageLevel(used, limit);
  const max = limit ?? Math.max(used, 1);
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={Math.min(max, Math.max(0, used))}
      aria-valuetext={valueText ?? formatValue(fraction, { kind: 'percent' })}
      className={cx(styles['usage-bar'], styles[shown])}
      data-ui="usage-bar"
      data-level={shown}
    >
      <span className={styles['fill']} style={{ inlineSize: `${String(fraction * 100)}%` }} />
    </div>
  );
}
