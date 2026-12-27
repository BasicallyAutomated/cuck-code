/**
 * ReferenceEntry — one documented name (the props' JSDoc in ../../types.ts says when to use it): the name in monospace
 * as its heading with its badges, a description, and the details behind a Disclosure.
 */
import { useId } from 'react';
import { t } from '../../adapters/strings.ts';
import type { ReferenceEntryProps } from '../../types.ts';
import { Badge } from '../../Badge/Badge.tsx';
import { Disclosure } from '../../Disclosure/Disclosure.tsx';
import { Heading } from '../../Heading/Heading.tsx';
import styles from './ReferenceEntry.module.css';

export function ReferenceEntry({
  name,
  badges = [],
  description,
  children,
  headingLevel = 3,
  id,
}: ReferenceEntryProps) {
  const titleId = useId();
  return (
    <article className={styles['reference-entry']} data-ui="reference-entry" id={id} aria-labelledby={titleId}>
      <div className={styles['head']}>
        <Heading level={headingLevel} size="sm" id={titleId}>
          <code className={styles['name']}>{name}</code>
        </Heading>
        {badges.map((badge) => (
          <Badge key={badge.id} tone={badge.tone ?? 'neutral'}>
            {badge.label}
          </Badge>
        ))}
      </div>
      {description === undefined ? null : <p className={styles['description']}>{description}</p>}
      {children === undefined ? null : (
        <Disclosure
          showLabel={t('ui.referenceEntry.show', { name })}
          hideLabel={t('ui.referenceEntry.hide', { name })}
          lazy
        >
          {children}
        </Disclosure>
      )}
    </article>
  );
}
