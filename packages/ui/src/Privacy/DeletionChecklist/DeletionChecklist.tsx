/**
 * DeletionChecklist — what an irreversible deletion does (props and when to use it: ../../types.ts): two titled
 * lists side by side on wide layouts (stacked on narrow ones) — what is deleted, each line led by a bin, and what is
 * kept, each led by a clock with its reason and period. A list with nothing in it is left out.
 */
import { useId } from 'react';
import { t } from '../../adapters/strings.ts';
import type { CopyText, DeletionChecklistItem, DeletionChecklistProps, IconName } from '../../types.ts';
import { Heading } from '../../Heading/Heading.tsx';
import { Icon } from '../../Icon/Icon.tsx';
import styles from './DeletionChecklist.module.css';

function Group({
  title,
  icon,
  items,
  level,
}: {
  readonly title: CopyText;
  readonly icon: IconName;
  readonly items: readonly DeletionChecklistItem[];
  readonly level: 3 | 4;
}) {
  const headingId = useId();
  if (items.length === 0) return null;
  return (
    <div className={styles['group']}>
      <Heading level={level} size="sm" id={headingId}>
        {title}
      </Heading>
      <ul aria-labelledby={headingId} className={styles['list']}>
        {items.map((item) => (
          <li key={item.id} className={styles['item']}>
            <span className={styles['icon']}>
              <Icon name={icon} size="sm" />
            </span>
            <span className={styles['text']}>
              <span>{item.label}</span>
              {item.detail === undefined ? null : <span className={styles['detail']}>{item.detail}</span>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function DeletionChecklist({ deleted, retained, headingLevel = 4 }: DeletionChecklistProps) {
  return (
    <div className={styles['deletion-checklist']} data-ui="deletion-checklist">
      <Group title={t('ui.deletionChecklist.deleted')} icon="trash" items={deleted} level={headingLevel} />
      <Group title={t('ui.deletionChecklist.retained')} icon="clock" items={retained} level={headingLevel} />
    </div>
  );
}
