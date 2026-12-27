/**
 * ChangelogEntry — one release's notes (props and when to use it: ../../types.ts): the version heading with its
 * UnreadDot, the release date, an optional Figure, then each section's title and its highlights as a list.
 */
import { useId } from 'react';
import { t } from '../../adapters/strings.ts';
import type { ChangelogEntryProps } from '../../types.ts';
import { Figure } from '../../Figure/Figure.tsx';
import { Heading } from '../../Heading/Heading.tsx';
import { formatDate } from '../../lib/dates.ts';
import { UnreadDot } from '../../UnreadDot/UnreadDot.tsx';
import styles from './ChangelogEntry.module.css';

export function ChangelogEntry({ release, unread = false, headingLevel = 3 }: ChangelogEntryProps) {
  const id = useId();
  const sectionLevel = Math.min(headingLevel + 1, 6) as 3 | 4 | 5;
  return (
    <article className={styles['changelog-entry']} aria-labelledby={`${id}-version`} data-ui="changelog-entry">
      <header className={styles['head']}>
        <Heading level={headingLevel} size="lg" id={`${id}-version`}>
          {release.version}
        </Heading>
        {unread ? <UnreadDot /> : null}
        <p className={styles['date']}>
          {t('ui.help.changelog.released')} <time dateTime={release.date}>{formatDate(release.date)}</time>
        </p>
      </header>
      {release.image === undefined ? null : <Figure src={release.image.src} alt={release.image.alt} />}
      {release.sections.map((section, index) => (
        <section key={section.title} className={styles['section']} aria-labelledby={`${id}-section-${String(index)}`}>
          <Heading level={sectionLevel} size="sm" id={`${id}-section-${String(index)}`}>
            {section.title}
          </Heading>
          <ul className={styles['items']}>
            {section.items.map((item) => (
              <li key={item} className={styles['item']}>
                {item}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </article>
  );
}
