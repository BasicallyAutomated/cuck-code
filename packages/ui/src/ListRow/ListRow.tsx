/**
 * ListRow — a list row's three slots (props and when to use it: ../types.ts): leading, the text block (title with
 * its badges, description, MetaLine, StatusLine) and trailing. The trailing slot sits at the end and drops under the text when
 * the row is narrow (compact layouts, 200% text), never squeezing the title.
 */
import type { ListRowProps } from '../types.ts';
import { MetaLine } from '../MetaLine/MetaLine.tsx';
import { StatusLine } from '../StatusLine/StatusLine.tsx';
import { cx } from '../lib/cx.ts';
import styles from './ListRow.module.css';

export function ListRow({
  title,
  description,
  meta,
  metaSeparator,
  leading,
  trailing,
  status,
  as = 'li',
  titleMono = false,
  titleId,
  badges,
}: ListRowProps) {
  const Tag = as;
  return (
    <Tag className={styles['list-row']} data-ui="list-row">
      {leading === undefined ? null : <span className={styles['leading']}>{leading}</span>}
      <span className={styles['text']}>
        <span className={styles['title-row']}>
          <span
            className={cx(styles['title'], titleMono && styles['mono'])}
            {...(titleId === undefined ? {} : { id: titleId })}
          >
            {title}
          </span>
          {badges === undefined ? null : <span className={styles['badges']}>{badges}</span>}
        </span>
        {description === undefined || description === '' ? null : (
          <span className={styles['description']}>{description}</span>
        )}
        {meta === undefined ? null : (
          <MetaLine items={meta} {...(metaSeparator === undefined ? {} : { separator: metaSeparator })} />
        )}
        {status === undefined ? null : <StatusLine status={status} />}
      </span>
      {trailing === undefined ? null : <span className={styles['trailing']}>{trailing}</span>}
    </Tag>
  );
}
