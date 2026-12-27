/**
 * ErrorState — an API error as catalog copy: `error.code` selects the message (src/copy/en/errors.ts); the
 * contract's developer `message` is never rendered. The request id sits in a collapsed disclosure for
 * support. `compact` is the inline form (history page edge, list footers): one line where it fits, wrapped (never
 * truncated) where it does not.
 */
import { t } from '../adapters/strings.ts';
import type { ErrorStateProps } from '../types.ts';
import { Button } from '../Button/Button.tsx';
import { Disclosure } from '../Disclosure/Disclosure.tsx';
import { Icon } from '../Icon/Icon.tsx';
import { cx } from '../lib/cx.ts';
import styles from './ErrorState.module.css';

export function ErrorState({ error, onRetry, title, compact = false }: ErrorStateProps) {
  const message = t(`errors.code.${error.code}`);
  const retry =
    onRetry === undefined ? null : (
      <Button variant={compact ? 'ghost' : 'secondary'} size="sm" icon="regenerate" onClick={onRetry}>
        {t('errors.retry')}
      </Button>
    );
  if (compact) {
    return (
      <div role="alert" className={cx(styles['error'], styles['compact'])}>
        <span className={styles['icon']}>
          <Icon name="error" size="sm" />
        </span>
        <span className={styles['message']}>{message}</span>
        {retry}
      </div>
    );
  }
  return (
    <div role="alert" className={styles['error']}>
      <span className={styles['icon']}>
        <Icon name="error" size="lg" />
      </span>
      <p className={styles['title']}>{title ?? t('errors.title')}</p>
      <p className={styles['message']}>{message}</p>
      {retry}
      {error.requestId === '' ? null : (
        <Disclosure showLabel={t('ui.errorState.details')} hideLabel={t('ui.errorState.hideDetails')}>
          <p className={styles['request-id']}>{t('errors.requestId', { requestId: error.requestId })}</p>
        </Disclosure>
      )}
    </div>
  );
}
