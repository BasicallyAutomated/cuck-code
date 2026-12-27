/**
 * DescriptionList — term → details pairs as a <dl> (props and when to use it: ../types.ts): stacked (term over
 * details), in two columns, or as a record's properties (term beside its value or the control that edits it).
 */
import type { DescriptionListProps } from '../types.ts';
import { cx } from '../lib/cx.ts';
import styles from './DescriptionList.module.css';

export function DescriptionList({ items, layout = 'stacked', label }: DescriptionListProps) {
  return (
    <dl
      className={cx(styles['list'], styles[layout])}
      data-ui="description-list"
      {...(label === undefined ? {} : { 'aria-label': label })}
    >
      {items.map((item) => (
        <div key={item.id} className={styles['item']}>
          <dt className={styles['term']}>{item.term}</dt>
          <dd className={styles['details']}>{item.details}</dd>
        </div>
      ))}
    </dl>
  );
}
