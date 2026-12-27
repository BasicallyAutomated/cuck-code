/**
 * SharePreview — what was shared into the app, as data (SharePreviewProps): a headed outline card with the title, the
 * text (its lines kept, clamped), the link (shown as text with a link icon, never followed), the files as
 * AttachmentChips and how many were left out.
 */
import { useId } from 'react';
import { t } from '../../adapters/strings.ts';
import type { SharePreviewProps } from '../../types.ts';
import { Card } from '../../Card/Card.tsx';
import { AttachmentChip } from '../../Chat/AttachmentChip/AttachmentChip.tsx';
import { Heading } from '../../Heading/Heading.tsx';
import { Icon } from '../../Icon/Icon.tsx';
import { formatCount, pluralForm } from '../../lib/count.ts';
import styles from './SharePreview.module.css';

export function SharePreview({ title, text, url, files = [], skipped = 0, headingLevel = 3 }: SharePreviewProps) {
  const headingId = useId();
  return (
    <div className={styles['share-preview']} data-ui="share-preview">
      <Card variant="outline" as="section" aria-labelledby={headingId}>
        <div className={styles['body']}>
          <Heading level={headingLevel} size="sm" id={headingId}>
            {t('ui.reach.share.preview')}
          </Heading>
          {title === undefined || title === '' ? null : <p className={styles['title']}>{title}</p>}
          {text === undefined || text === '' ? null : <p className={styles['text']}>{text}</p>}
          {url === undefined || url === '' ? null : (
            <p className={styles['url']}>
              <span className={styles['url-icon']}>
                <Icon name="link" size="sm" label={t('ui.reach.share.link')} />
              </span>
              <span className={styles['url-text']}>{url}</span>
            </p>
          )}
          {files.length === 0 ? null : (
            <ul
              className={styles['files']}
              aria-label={t(`ui.reach.share.files.${pluralForm(files.length)}`, { count: formatCount(files.length) })}
            >
              {files.map((file) => (
                <li key={file.id}>
                  <AttachmentChip file={{ name: file.name, mimeType: file.mimeType, sizeBytes: file.sizeBytes }} />
                </li>
              ))}
            </ul>
          )}
          {skipped === 0 ? null : (
            <p className={styles['skipped']}>
              {t(`ui.reach.share.skipped.${pluralForm(skipped)}`, { count: formatCount(skipped) })}
            </p>
          )}
        </div>
      </Card>
    </div>
  );
}
