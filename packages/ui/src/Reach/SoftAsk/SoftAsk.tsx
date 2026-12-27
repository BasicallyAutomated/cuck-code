/**
 * SoftAsk — the app's own question before a permission prompt (SoftAskProps): an outline Card with a CardHeader
 * (icon tile, title, why), what the user gets (a checked list), what happens next, then Accept / Not now (an
 * ActionBar) — or, when the permission was refused before, a Callout on how to allow it again.
 */
import { useId } from 'react';
import { t } from '../../adapters/strings.ts';
import type { SoftAskProps } from '../../types.ts';
import { ActionBar } from '../../ActionBar/ActionBar.tsx';
import { Callout } from '../../Callout/Callout.tsx';
import { Card } from '../../Card/Card.tsx';
import { CardHeader } from '../../CardHeader/CardHeader.tsx';
import { Icon } from '../../Icon/Icon.tsx';
import styles from './SoftAsk.module.css';

export function SoftAsk({
  icon,
  title,
  description,
  benefits = [],
  note,
  acceptLabel,
  dismissLabel,
  onAccept,
  onDismiss,
  pending = false,
  blocked,
  headingLevel = 3,
}: SoftAskProps) {
  const titleId = useId();
  return (
    <div className={styles['soft-ask']} data-ui="soft-ask">
      <Card variant="outline" aria-labelledby={titleId}>
        <div className={styles['body']}>
          <CardHeader icon={icon} title={title} titleId={titleId} headingLevel={headingLevel} subtitle={description} />
          {benefits.length === 0 ? null : (
            <ul className={styles['benefits']} aria-label={t('ui.reach.softAsk.benefits')}>
              {benefits.map((benefit) => (
                <li key={benefit} className={styles['benefit']}>
                  <span className={styles['check']}>
                    <Icon name="check" size="sm" />
                  </span>
                  {benefit}
                </li>
              ))}
            </ul>
          )}
          {blocked === undefined ? (
            <>
              {note === undefined ? null : <p className={styles['note']}>{note}</p>}
              <ActionBar
                label={title}
                actions={[
                  { id: 'accept', label: acceptLabel, variant: 'primary', loading: pending, onSelect: onAccept },
                  { id: 'dismiss', label: dismissLabel, variant: 'ghost', disabled: pending, onSelect: onDismiss },
                ]}
              />
            </>
          ) : (
            <Callout tone="warning">{blocked}</Callout>
          )}
        </div>
      </Card>
    </div>
  );
}
