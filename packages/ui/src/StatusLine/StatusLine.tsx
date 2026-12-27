/**
 * StatusLine — a status word with its dot (StatusIndicator) and an optional detail, over a thin ProgressBar while
 * the status carries `progress` (a number: how far; `null`: under way, amount unknown). The bar is named by the
 * status word, so it is read as "Indexing, 40%".
 */
import type { StatusLineProps } from '../types.ts';
import { Icon } from '../Icon/Icon.tsx';
import { ProgressBar } from '../ProgressBar/ProgressBar.tsx';
import { StatusIndicator } from '../StatusIndicator/StatusIndicator.tsx';
import styles from './StatusLine.module.css';

export function StatusLine({ status, detail }: StatusLineProps) {
  return (
    <div className={styles['status-line']} data-ui="status-line">
      <span className={styles['head']}>
        {status.icon === undefined ? null : (
          <span className={styles['icon']} aria-hidden="true">
            <Icon name={status.icon} size="sm" />
          </span>
        )}
        <StatusIndicator tone={status.tone}>{status.label}</StatusIndicator>
        {detail === undefined ? null : <span className={styles['detail']}>{detail}</span>}
      </span>
      {status.progress === undefined ? null : (
        <ProgressBar
          label={status.label}
          hideLabel
          size="sm"
          value={status.progress === null ? null : Math.round(status.progress * 1000) / 10}
        />
      )}
    </div>
  );
}
