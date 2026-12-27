/**
 * GoalCard — a savings goal as an ItemCard: its name, a Meter of saved against the target, the target date as a fact
 * and, once the target is reached, "Reached" in words. Composes only library parts.
 */
import { t } from '../../adapters/strings.ts';
import type { GoalCardProps, MetaItem } from '../../types.ts';
import { ItemCard } from '../../ItemCard/ItemCard.tsx';
import { formatDate } from '../../lib/dates.ts';
import { Meter } from '../../Meter/Meter.tsx';
import { moneyToNumber } from '../format.ts';

export function GoalCard({
  name,
  saved,
  target,
  targetDate = null,
  actions,
  overflow,
  actionsLabel,
  headingLevel = 3,
  as = 'div',
}: GoalCardProps) {
  const reached = saved.amountMinor >= target.amountMinor;
  const meta: MetaItem[] =
    targetDate === null
      ? []
      : [{ id: 'by', icon: 'calendar', label: t('ui.finance.goal.by', { date: formatDate(targetDate) }) }];
  return (
    <ItemCard
      as={as}
      title={name}
      headingLevel={headingLevel}
      icon="goal"
      {...(reached ? { status: { tone: 'success', label: t('ui.finance.goal.reached'), icon: 'success' } } : {})}
      {...(meta.length === 0 ? {} : { meta })}
      {...(actions === undefined ? {} : { actions })}
      {...(overflow === undefined ? {} : { overflow })}
      {...(actionsLabel === undefined ? {} : { actionsLabel })}
    >
      <Meter
        label={t('ui.finance.goal.saved')}
        value={moneyToNumber(saved)}
        max={moneyToNumber(target)}
        format={{ kind: 'currency', currency: target.currency }}
      />
    </ItemCard>
  );
}
