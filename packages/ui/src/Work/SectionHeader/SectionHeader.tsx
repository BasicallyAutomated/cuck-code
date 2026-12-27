/** SectionHeader — a heading with an optional count, description and end controls (SectionHeaderProps). */
import { t } from '../../adapters/strings.ts';
import type { SectionHeaderProps } from '../../types.ts';
import { CountBadge } from '../../CountBadge/CountBadge.tsx';
import { Heading } from '../../Heading/Heading.tsx';
import { formatCount, pluralForm } from '../../lib/count.ts';
import { Text } from '../../Text/Text.tsx';
import styles from './SectionHeader.module.css';

export function SectionHeader({ title, level = 2, id, count, countLabel, description, actions }: SectionHeaderProps) {
  return (
    <div className={styles['section-header']} data-ui="section-header">
      <div className={styles['title-row']}>
        <Heading level={level} size={level === 2 ? 'md' : 'sm'} {...(id === undefined ? {} : { id })}>
          {title}
        </Heading>
        {count === undefined ? null : (
          <CountBadge
            count={count}
            tone="neutral"
            description={countLabel ?? t(`ui.work.section.count.${pluralForm(count)}`, { count: formatCount(count) })}
          />
        )}
        {actions === undefined ? null : <div className={styles['actions']}>{actions}</div>}
      </div>
      {description === undefined ? null : (
        <Text size="sm" tone="muted">
          {description}
        </Text>
      )}
    </div>
  );
}
