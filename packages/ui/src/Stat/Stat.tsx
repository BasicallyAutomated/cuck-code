/**
 * Stat — a headline figure in the display face, its change against the previous period (an arrow, the size of the
 * change and what it compares with), and an optional sparkline. The change is toned by what it means: a rise in
 * revenue is good news, a rise in errors is not (`changeIntent`).
 */
import { t } from '../adapters/strings.ts';
import type { ChangeIntent, IconName, StatProps, TextTone } from '../types.ts';
import { cx } from '../lib/cx.ts';
import { Icon } from '../Icon/Icon.tsx';
import { Sparkline } from '../Chart/Sparkline.tsx';
import { formatChange, formatValue } from '../Chart/format.ts';
import hidden from '../primitives/visually-hidden.module.css';
import styles from './Stat.module.css';

/** Changes smaller than this (in either direction) read as "no change". */
const FLAT = 0.0005;

function changeTone(change: number, intent: ChangeIntent): TextTone {
  if (Math.abs(change) < FLAT || intent === 'neutral') return 'muted';
  return change > 0 === (intent === 'increase') ? 'success' : 'danger';
}

export function Stat({ value, format, change, changeIntent = 'increase', changeLabel, trend }: StatProps) {
  const direction = change === undefined ? null : Math.abs(change) < FLAT ? 'flat' : change > 0 ? 'up' : 'down';
  const icon: Readonly<Record<'up' | 'down' | 'flat', IconName>> = {
    up: 'trendUp',
    down: 'trendDown',
    flat: 'trendFlat',
  };
  return (
    <div className={styles['stat']} data-ui="stat">
      <span className={styles['value']}>{formatValue(value, format)}</span>
      {change === undefined || direction === null ? null : (
        <span className={styles['change-row']}>
          <span className={cx(styles['change'], styles[`tone-${changeTone(change, changeIntent)}`])}>
            <Icon name={icon[direction]} size="sm" />
            <span aria-hidden="true">{direction === 'flat' ? null : formatChange(change)}</span>
            <span className={hidden['visually-hidden']}>
              {direction === 'flat'
                ? t('ui.stat.change.flat')
                : t(direction === 'up' ? 'ui.stat.change.up' : 'ui.stat.change.down', { value: formatChange(change) })}
            </span>
          </span>
          <span className={styles['compared']}>{changeLabel ?? t('ui.stat.comparedWith')}</span>
        </span>
      )}
      {trend !== undefined && trend.length > 1 ? (
        <span className={styles['trend']}>
          <Sparkline values={trend} />
        </span>
      ) : null}
    </div>
  );
}
