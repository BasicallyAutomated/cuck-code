/**
 * ConsentBanner — the first-visit privacy question (props and when to use it: ../../types.ts): a region named by its
 * title, docked at the window's bottom edge (above bottom tabs) on the sticky layer, so dialogs still cover it and
 * the page behind stays usable. Reject all and Accept all are the same kind of button, side by side; Customise is
 * beside them. Spoken once, politely, when it appears.
 */
import { useEffect, useId } from 'react';
import { t } from '../../adapters/strings.ts';
import type { ConsentBannerProps } from '../../types.ts';
import { ActionBar } from '../../ActionBar/ActionBar.tsx';
import { announce } from '../../Announcer/store.ts';
import { cx } from '../../lib/cx.ts';
import styles from './ConsentBanner.module.css';

export function ConsentBanner({
  title,
  description,
  links,
  notice,
  onAcceptAll,
  onRejectAll,
  onCustomise,
  presentation = 'docked',
}: ConsentBannerProps) {
  const titleId = useId();
  useEffect(() => {
    announce(title, 'polite');
  }, [title]);
  return (
    <section
      aria-labelledby={titleId}
      className={cx(styles['consent-banner'], presentation === 'docked' && styles['docked'])}
      data-ui="consent-banner"
    >
      <div className={styles['text']}>
        <h2 id={titleId} className={styles['title']}>
          {title}
        </h2>
        {notice === undefined ? null : <p className={styles['notice']}>{notice}</p>}
        <p className={styles['description']}>{description}</p>
        {links === undefined ? null : <div className={styles['links']}>{links}</div>}
      </div>
      <div className={styles['actions']}>
        <ActionBar
          label={t('ui.consentBanner.actions')}
          size="md"
          actions={[
            { id: 'reject', label: t('ui.consentBanner.rejectAll'), onSelect: onRejectAll },
            { id: 'accept', label: t('ui.consentBanner.acceptAll'), onSelect: onAcceptAll },
            { id: 'customise', label: t('ui.consentBanner.customise'), variant: 'ghost', onSelect: onCustomise },
          ]}
        />
      </div>
    </section>
  );
}
