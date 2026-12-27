/**
 * PrintMessage — an `article` per message: a header line (the author as an h2, then the time and the meta, each
 * after the catalog's middle dot), the rendered text, then the parts. The header never ends a page.
 */
import { t } from '../../adapters/strings.ts';
import type { PrintMessageProps } from '../../types.ts';
import { cx } from '../../lib/cx.ts';
import styles from './PrintMessage.module.css';

export function PrintMessage({ author, authorKind, time, meta, children, parts }: PrintMessageProps) {
  return (
    <article className={cx(styles['message'], styles[authorKind])} data-ui="print-message">
      <header className={styles['header']}>
        <h2 className={styles['author']}>{author}</h2>
        {time === undefined ? null : (
          <span className={styles['fact']}>
            <span aria-hidden="true">{t('ui.print.separator')}</span>
            {time}
          </span>
        )}
        {meta === undefined ? null : (
          <span className={styles['fact']}>
            <span aria-hidden="true">{t('ui.print.separator')}</span>
            {meta}
          </span>
        )}
      </header>
      {children === undefined ? null : <div className={styles['body']}>{children}</div>}
      {parts === undefined ? null : <div className={styles['parts']}>{parts}</div>}
    </article>
  );
}
