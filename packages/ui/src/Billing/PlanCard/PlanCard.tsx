/**
 * PlanCard — one plan as a card: CardHeader (name, a "Current plan" / "Recommended" badge, the description), the
 * PriceTag for the interval, the highlights as a FeatureList and the actions as a full-width ActionBar at the foot.
 * The recommended plan's Card carries the accent edge (one accent moment per table). An `article` named by its
 * heading.
 */
import { useId } from 'react';
import { t } from '../../adapters/strings.ts';
import type { PlanCardProps } from '../../types.ts';
import { ActionBar } from '../../ActionBar/ActionBar.tsx';
import { Badge } from '../../Badge/Badge.tsx';
import { Card } from '../../Card/Card.tsx';
import { CardHeader } from '../../CardHeader/CardHeader.tsx';
import { FeatureList } from '../FeatureList/FeatureList.tsx';
import { PriceTag } from '../PriceTag/PriceTag.tsx';
import styles from './PlanCard.module.css';

export function PlanCard({ plan, interval, current = false, actions = [], headingLevel = 3 }: PlanCardProps) {
  const headingId = useId();
  const price = plan.price === null ? null : plan.price[interval];
  const sold = plan.price === null || price !== null;
  const meta = current ? (
    <Badge tone="success">{t('ui.planCard.current')}</Badge>
  ) : plan.recommended === true ? (
    <Badge tone="accent">{t('ui.planCard.recommended')}</Badge>
  ) : undefined;
  return (
    <Card as="article" aria-labelledby={headingId} accent={plan.recommended === true}>
      <div className={styles['plan-card']} data-ui="plan-card">
        <CardHeader
          titleId={headingId}
          headingLevel={headingLevel}
          title={plan.name}
          subtitle={plan.description}
          {...(meta === undefined ? {} : { badges: meta })}
        />
        {sold ? <PriceTag value={price} {...(price === null ? {} : { per: interval })} /> : null}
        <div className={styles['highlights']}>
          <FeatureList items={plan.highlights} label={t('ui.planCard.includes', { plan: plan.name })} />
        </div>
        <ActionBar actions={actions} fill size="md" />
      </div>
    </Card>
  );
}
