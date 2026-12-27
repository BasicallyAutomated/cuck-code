/**
 * HelpArticleList — articles as rows that open them (props and when to use it: ../../types.ts). Each row is one
 * button (an optional icon, the title with an UnreadDot when new, the summary, the category, a chevron), so the whole
 * row is the target and the title (and "New") is its name; the summary and category describe it.
 */
import { useId } from 'react';
import { t } from '../../adapters/strings.ts';
import type { HelpArticleListProps } from '../../types.ts';
import { Heading } from '../../Heading/Heading.tsx';
import { Icon } from '../../Icon/Icon.tsx';
import { Pressable } from '../../primitives/Pressable.tsx';
import { UnreadDot } from '../../UnreadDot/UnreadDot.tsx';
import styles from './HelpArticleList.module.css';

export function HelpArticleList({
  label,
  articles,
  onOpen,
  title,
  headingLevel = 3,
  empty,
  hideCategory = false,
}: HelpArticleListProps) {
  const base = useId();
  const headingId = `${base}-heading`;
  const heading =
    title === undefined ? null : (
      <Heading level={headingLevel} size="sm" id={headingId}>
        {title}
      </Heading>
    );
  if (articles.length === 0) {
    return empty === undefined ? null : (
      <div className={styles['help-article-list']} data-ui="help-article-list">
        {heading}
        <p className={styles['empty']}>{empty}</p>
      </div>
    );
  }
  return (
    <div className={styles['help-article-list']} data-ui="help-article-list">
      {heading}
      <ul className={styles['list']} aria-label={label}>
        {articles.map((article, index) => {
          const id = `${base}-${String(index)}`;
          const showCategory = !hideCategory && article.category !== undefined;
          const describedBy = [
            article.summary === undefined ? undefined : `${id}-summary`,
            showCategory ? `${id}-category` : undefined,
          ]
            .filter(Boolean)
            .join(' ');
          return (
            <li key={article.id}>
              <Pressable
                appearance="item"
                inset
                data-ui="help-article-row"
                className={styles['row']}
                aria-labelledby={article.unread === true ? `${id}-title ${id}-unread` : `${id}-title`}
                {...(describedBy === '' ? {} : { 'aria-describedby': describedBy })}
                onClick={() => {
                  onOpen(article.id);
                }}
              >
                {article.icon === undefined ? null : (
                  <span className={styles['icon']}>
                    <Icon name={article.icon} />
                  </span>
                )}
                <span className={styles['text']}>
                  <span className={styles['title-row']}>
                    <span id={`${id}-title`} className={styles['title']}>
                      {article.title}
                    </span>
                    {article.unread === true ? (
                      <>
                        <UnreadDot label={null} />
                        {/* Part of the row's name ("What's new New"): `hidden` text still counts for aria-labelledby. */}
                        <span id={`${id}-unread`} hidden>
                          {t('ui.unreadDot.label')}
                        </span>
                      </>
                    ) : null}
                  </span>
                  {article.summary === undefined ? null : (
                    <span id={`${id}-summary`} className={styles['summary']}>
                      {article.summary}
                    </span>
                  )}
                  {showCategory ? (
                    <span id={`${id}-category`} className={styles['category']}>
                      {article.category}
                    </span>
                  ) : null}
                </span>
                <span className={styles['chevron']}>
                  <Icon name="chevronRight" size="sm" />
                </span>
              </Pressable>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
