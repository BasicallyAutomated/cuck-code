/**
 * DocumentCard — a document a reply wrote or changed (the props' JSDoc in ../../types.ts says when to use it): a
 * quiet bordered record like ToolCallCard, the document icon in a soft tile, the title, "Created · summary", then
 * Open and the optional link. A named group, so a screen reader hears what the card is before its controls.
 */
import { useId } from 'react';
import { t } from '@cuckcode/ui/internal/adapters/strings.ts';
import type { DocumentCardProps } from '@cuckcode/ui/internal/types.ts';
import { Button } from '@cuckcode/ui/internal/Button/Button.tsx';
import { Icon } from '@cuckcode/ui/internal/Icon/Icon.tsx';
import { Link } from '@cuckcode/ui/internal/Link/Link.tsx';
import styles from './DocumentCard.module.css';

export function DocumentCard({ title, action, summary, onOpen, openRef, link }: DocumentCardProps) {
  const titleId = useId();
  const shown = title.trim() === '' ? t('ui.documentCard.untitled') : title;
  return (
    <div
      role="group"
      aria-label={t(`ui.documentCard.label.${action}`, { title: shown })}
      className={styles['document-card']}
      data-ui="document-card"
    >
      <span className={styles['icon']} aria-hidden="true">
        <Icon name="document" />
      </span>
      <div className={styles['text']}>
        <span id={titleId} className={styles['title']}>
          {shown}
        </span>
        <span className={styles['meta']}>
          <span className={styles['action']}>{t(`ui.documentCard.action.${action}`)}</span>
          {summary === undefined || summary.trim() === '' ? null : (
            <>
              <span aria-hidden="true"> · </span>
              {summary}
            </>
          )}
        </span>
      </div>
      <div className={styles['actions']}>
        <Button
          {...(openRef === undefined ? {} : { ref: openRef })}
          variant="secondary"
          size="sm"
          onClick={onOpen}
          aria-describedby={titleId}
        >
          {t('ui.documentCard.open')}
        </Button>
        {link === undefined ? null : (
          <span className={styles['link']}>
            <Link to={link.to}>{link.label}</Link>
          </span>
        )}
      </div>
    </div>
  );
}
