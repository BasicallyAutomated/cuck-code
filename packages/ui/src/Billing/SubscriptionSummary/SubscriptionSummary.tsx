/**
 * SubscriptionSummary — a Card: CardHeader (the plan's name, its status Badge), the PriceTag for its interval, a
 * caption (renewal, a scheduled change) and an ActionBar.
 */
import { useId } from 'react';
import { t } from '../../adapters/strings.ts';
import type { SubscriptionSummaryProps, Tone } from '../../types.ts';
import { ActionBar } from '../../ActionBar/ActionBar.tsx';
import { Badge } from '../../Badge/Badge.tsx';
import { Card } from '../../Card/Card.tsx';
import { CardHeader } from '../../CardHeader/CardHeader.tsx';
import { Text } from '../../Text/Text.tsx';
import { PriceTag } from '../PriceTag/PriceTag.tsx';

const STATUS_TONE: Readonly<Record<SubscriptionSummaryProps['status'], Tone>> = {
  active: 'success',
  trialing: 'accent',
  past_due: 'danger',
  canceled: 'neutral',
};

export function SubscriptionSummary({
  planName,
  status,
  price,
  interval,
  caption,
  actions = [],
  headingLevel = 3,
}: SubscriptionSummaryProps) {
  const headingId = useId();
  return (
    <div data-ui="subscription-summary">
      <Card as="section" aria-labelledby={headingId} padding="4">
        <CardHeader
          titleId={headingId}
          headingLevel={headingLevel}
          eyebrow={t('ui.planCard.current')}
          title={planName}
          badges={<Badge tone={STATUS_TONE[status]}>{t(`ui.subscription.status.${status}`)}</Badge>}
        />
        <div>
          <PriceTag value={price} size="md" {...(price === null || interval === null ? {} : { per: interval })} />
        </div>
        {caption === undefined ? null : (
          <Text size="sm" tone="muted">
            {caption}
          </Text>
        )}
        <ActionBar actions={actions} align="start" size="md" />
      </Card>
    </div>
  );
}
