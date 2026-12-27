/**
 * PricingTable — the Monthly / Yearly switch (SegmentedControl, only with `onIntervalChange`), then the plans as
 * PlanCards in a list: auto-filling columns, one on phones. What a plan's button does is the caller's
 * (`actionsFor`).
 */
import { t } from '../../adapters/strings.ts';
import type { PricingTableProps } from '../../types.ts';
import { SegmentedControl } from '../../SegmentedControl/SegmentedControl.tsx';
import { PlanCard } from '../PlanCard/PlanCard.tsx';
import styles from './PricingTable.module.css';

export function PricingTable({
  plans,
  interval,
  onIntervalChange,
  currentPlanId,
  actionsFor,
  label,
  headingLevel = 3,
}: PricingTableProps) {
  return (
    <div className={styles['pricing-table']} data-ui="pricing-table">
      {onIntervalChange === undefined ? null : (
        <div className={styles['interval']}>
          <SegmentedControl
            label={t('ui.pricingTable.interval.label')}
            value={interval}
            options={[
              { value: 'month', label: t('ui.pricingTable.interval.month') },
              { value: 'year', label: t('ui.pricingTable.interval.year') },
            ]}
            onChange={onIntervalChange}
          />
        </div>
      )}
      <ul className={styles['plans']} aria-label={label}>
        {plans.map((plan) => (
          <li key={plan.id} className={styles['plan']}>
            <PlanCard
              plan={plan}
              interval={interval}
              current={plan.id === currentPlanId}
              actions={actionsFor(plan)}
              headingLevel={headingLevel}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
