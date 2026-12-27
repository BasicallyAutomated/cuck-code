/**
 * HelpArticleHeader — an article's head (props and when to use it: ../../types.ts): the category eyebrow, the title
 * (focusable, so opening an article can move focus to it) and the last-updated date.
 */
import { t } from '../../adapters/strings.ts';
import type { HelpArticleHeaderProps } from '../../types.ts';
import { Heading } from '../../Heading/Heading.tsx';
import { formatDate } from '../../lib/dates.ts';
import styles from './HelpArticleHeader.module.css';

export function HelpArticleHeader({ title, category, updated, headingLevel = 2, titleRef }: HelpArticleHeaderProps) {
  const day = updated?.slice(0, 10);
  return (
    <header className={styles['help-article-header']} data-ui="help-article-header">
      {category === undefined ? null : <p className={styles['eyebrow']}>{category}</p>}
      <Heading level={headingLevel} size="xl" tabIndex={-1} {...(titleRef === undefined ? {} : { ref: titleRef })}>
        {title}
      </Heading>
      {day === undefined ? null : (
        <p className={styles['updated']}>
          {t('ui.help.article.updated')} <time dateTime={day}>{formatDate(day)}</time>
        </p>
      )}
    </header>
  );
}
