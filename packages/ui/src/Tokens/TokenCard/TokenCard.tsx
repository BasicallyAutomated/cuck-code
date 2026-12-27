/**
 * TokenCard — one design token documented: the sample at the start, then the title, the copyable name and value,
 * the "use for" note, and whatever the caller adds (per-scheme samples, contrast). Wraps to one column when narrow.
 */
import { useId } from 'react';
import type { TokenCardProps } from '../../types.ts';
import { TokenValue } from '../TokenValue/TokenValue.tsx';
import styles from './TokenCard.module.css';

export function TokenCard({ title, token, value, note, sample, children, as: Tag = 'div' }: TokenCardProps) {
  const titleId = useId();
  return (
    <Tag className={styles['token-card']} data-ui="token-card" data-token={token} aria-labelledby={titleId}>
      {sample === undefined ? null : <div className={styles['sample']}>{sample}</div>}
      <div className={styles['body']}>
        <span id={titleId} className={styles['title']}>
          {title}
        </span>
        {token === undefined && value === undefined ? null : (
          <div className={styles['values']}>
            {token === undefined ? null : <TokenValue value={token} />}
            {value === undefined ? null : <TokenValue value={value} />}
          </div>
        )}
        {note === undefined ? null : <p className={styles['note']}>{note}</p>}
        {children}
      </div>
    </Tag>
  );
}
