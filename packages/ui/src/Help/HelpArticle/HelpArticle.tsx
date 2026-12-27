/**
 * HelpArticle — one help article (props and when to use it: ../../types.ts): HelpArticleHeader, the body slot at a
 * readable measure, the related articles (HelpArticleList) and the foot. An `article` named by its title.
 */
import { useId } from 'react';
import { t } from '../../adapters/strings.ts';
import type { HelpArticleProps } from '../../types.ts';
import { HelpArticleHeader } from '../HelpArticleHeader/HelpArticleHeader.tsx';
import { HelpArticleList } from '../HelpArticleList/HelpArticleList.tsx';
import styles from './HelpArticle.module.css';

export function HelpArticle({
  title,
  category,
  updated,
  children,
  related = [],
  onOpenRelated,
  footer,
  headingLevel = 2,
  titleRef,
}: HelpArticleProps) {
  const id = useId();
  return (
    <article className={styles['help-article']} aria-labelledby={`${id}-title`} data-ui="help-article">
      <span id={`${id}-title`} hidden>
        {title}
      </span>
      <HelpArticleHeader
        title={title}
        headingLevel={headingLevel}
        {...(category === undefined ? {} : { category })}
        {...(updated === undefined ? {} : { updated })}
        {...(titleRef === undefined ? {} : { titleRef })}
      />
      <div className={styles['body']}>{children}</div>
      {related.length > 0 && onOpenRelated !== undefined ? (
        <HelpArticleList
          label={t('ui.help.article.related')}
          title={t('ui.help.article.related')}
          headingLevel={headingLevel === 2 ? 3 : 4}
          articles={related}
          onOpen={onOpenRelated}
        />
      ) : null}
      {footer === undefined ? null : <div className={styles['footer']}>{footer}</div>}
    </article>
  );
}
