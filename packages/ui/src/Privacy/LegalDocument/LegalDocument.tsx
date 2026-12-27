/**
 * LegalDocument — a versioned legal text (props and when to use it: ../../types.ts): an `article` named by its
 * heading, the version and effective date as a MetaLine, an optional notice, then the body, at a reading measure.
 */
import { useId } from 'react';
import { t } from '../../adapters/strings.ts';
import type { LegalDocumentProps } from '../../types.ts';
import { Heading } from '../../Heading/Heading.tsx';
import { MetaLine } from '../../MetaLine/MetaLine.tsx';
import { formatLegalDate } from '../format.ts';
import styles from './LegalDocument.module.css';

export function LegalDocument({ title, version, effective, notice, children, headingLevel = 1 }: LegalDocumentProps) {
  const headingId = useId();
  return (
    <article aria-labelledby={headingId} className={styles['legal-document']} data-ui="legal-document">
      <header className={styles['header']}>
        <Heading level={headingLevel} size={headingLevel === 1 ? '2xl' : 'xl'} id={headingId}>
          {title}
        </Heading>
        <MetaLine
          size="sm"
          label={t('ui.legalDocument.details')}
          items={[
            { id: 'version', label: t('ui.legalDocument.version', { version }) },
            {
              id: 'effective',
              label: t('ui.legalDocument.effective', { date: formatLegalDate(effective) }),
            },
          ]}
        />
      </header>
      {notice}
      <div className={styles['body']}>{children}</div>
    </article>
  );
}
