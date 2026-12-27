/**
 * ConsentHeader — who is asking (the props' JSDoc in ../../types.ts says when to use it): a CardHeader with the icon
 * tile, what it is as the eyebrow, its name as the heading, and under it the publisher with a Verified badge or an
 * "Unverified publisher" note, and their site.
 */
import { t } from '../../adapters/strings.ts';
import type { ConsentHeaderProps } from '../../types.ts';
import { Badge } from '../../Badge/Badge.tsx';
import { CardHeader } from '../../CardHeader/CardHeader.tsx';
import { Icon } from '../../Icon/Icon.tsx';
import { Link } from '../../Link/Link.tsx';
import styles from './ConsentHeader.module.css';

export function ConsentHeader({ subject, headingLevel = 2 }: ConsentHeaderProps) {
  return (
    <header className={styles['consent-header']} data-ui="consent-header">
      <CardHeader
        icon={subject.icon}
        title={subject.name}
        headingLevel={headingLevel}
        {...(subject.kind === undefined ? {} : { eyebrow: subject.kind })}
        subtitle={
          <span className={styles['subtitle']}>
            <span className={styles['publisher']}>
              {t('ui.consentHeader.publisher', { publisher: subject.publisher })}
              {subject.verified ? (
                <Badge tone="success">{t('ui.consentHeader.verified')}</Badge>
              ) : (
                <span className={styles['unverified']}>
                  <Icon name="warning" size="sm" />
                  {t('ui.consentHeader.unverified')}
                </span>
              )}
            </span>
            {subject.url === undefined || subject.url === null ? null : (
              <Link to={subject.url} external>
                {t('ui.consentHeader.site', { publisher: subject.publisher })}
              </Link>
            )}
          </span>
        }
      />
    </header>
  );
}
