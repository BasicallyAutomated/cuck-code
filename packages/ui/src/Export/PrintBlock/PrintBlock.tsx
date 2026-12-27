/**
 * PrintBlock — a bordered box with a label line (the label, then the meta fact) over its content: prose, or the
 * text preformatted in the mono face (`code`), then an optional list of entries (numbered with `ordered`).
 * `danger` marks a failed tool result by its border and label.
 */
import { t } from '../../adapters/strings.ts';
import type { PrintBlockProps } from '../../types.ts';
import { cx } from '../../lib/cx.ts';
import styles from './PrintBlock.module.css';

export function PrintBlock({
  label,
  meta,
  variant = 'prose',
  tone = 'default',
  children,
  items = [],
  ordered = false,
}: PrintBlockProps) {
  const List = ordered ? 'ol' : 'ul';
  return (
    <section className={cx(styles['block'], tone === 'danger' && styles['danger'])} data-ui="print-block">
      <p className={styles['label']}>
        <span className={styles['name']}>{label}</span>
        {meta === undefined ? null : (
          <>
            <span aria-hidden="true">{t('ui.print.separator')}</span>
            <span>{meta}</span>
          </>
        )}
      </p>
      {children === undefined ? null : variant === 'code' ? (
        <pre className={styles['code']}>{children}</pre>
      ) : (
        <div className={styles['prose']}>{children}</div>
      )}
      {items.length === 0 ? null : (
        <List className={styles['list']}>
          {items.map((item) => (
            <li key={item.id}>{item.content}</li>
          ))}
        </List>
      )}
    </section>
  );
}
