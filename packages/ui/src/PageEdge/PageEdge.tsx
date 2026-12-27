/**
 * PageEdge — the edge of a paged list (older history above a thread, more items below a list): loading,
 * inline error with Retry (never automatic), end-of-list marker, or idle. With `reserveSpace` it always
 * occupies the constant loader height token, so switching state never shifts the content next to it — the
 * timeline's scroll anchor depends on that. Not a live region: paging progress is announced once, by the
 * owner, through useAnnounce; only a failure interrupts (ErrorState's alert).
 */
import type { PageEdgeProps } from '../types.ts';
import { ErrorState } from '../ErrorState/ErrorState.tsx';
import { cx } from '../lib/cx.ts';
import { Spinner } from '../Spinner/Spinner.tsx';
import styles from './PageEdge.module.css';

const UNKNOWN_ERROR: NonNullable<PageEdgeProps['error']> = {
  code: 'unknown',
  message: '',
  retryable: true,
  requestId: '',
};

export function PageEdge({ state, loadingLabel, endLabel, error, onRetry, reserveSpace = false }: PageEdgeProps) {
  let body = null;
  if (state === 'loading') {
    body = (
      <span className={styles['loading']}>
        <Spinner size="sm" />
        <span>{loadingLabel}</span>
      </span>
    );
  } else if (state === 'error') {
    body = <ErrorState compact error={error ?? UNKNOWN_ERROR} {...(onRetry === undefined ? {} : { onRetry })} />;
  } else if (state === 'end') {
    body = <span className={styles['end']}>{endLabel}</span>;
  }
  if (body === null && !reserveSpace) return null;
  return (
    <div data-state={state} className={cx(styles['edge'], reserveSpace && styles['reserved'])}>
      {body}
    </div>
  );
}
