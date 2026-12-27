/**
 * BudgetMeter — a category's monthly budget: icon and name with "spent of limit", the UsageBar in the level's colour
 * and the level in words ("$70.00 left", "Nearly spent", "$30.00 over"), actions at the end.
 */
import { t } from '../../adapters/strings.ts';
import type { CopyText } from '../../strings/copy-text.ts';
import type { BudgetMeterProps, UsageLevel } from '../../types.ts';
import { Badge } from '../../Badge/Badge.tsx';
import { UsageBar } from '../../Billing/UsageBar/UsageBar.tsx';
import { Text } from '../../Text/Text.tsx';
import { CategoryIcon } from '../CategoryIcon/CategoryIcon.tsx';
import { budgetLevel, BUDGET_WARN_AT, formatAmount } from '../format.ts';
import styles from './BudgetMeter.module.css';

const BAR_LEVEL = { ok: 'ok', warning: 'warning', over: 'reached' } as const satisfies Record<string, UsageLevel>;

export function BudgetMeter({
  category,
  spent,
  limit,
  warnAt = BUDGET_WARN_AT,
  actions,
  as = 'div',
}: BudgetMeterProps) {
  const Element = as;
  const level = budgetLevel(spent.amountMinor, limit.amountMinor, warnAt);
  const figures = t('ui.finance.budget.spentOf', { spent: formatAmount(spent), limit: formatAmount(limit) });
  const remaining = { amountMinor: Math.abs(limit.amountMinor - spent.amountMinor), currency: limit.currency };
  return (
    <Element className={styles['budget-meter']} data-ui="budget-meter" data-level={level}>
      <div className={styles['head']}>
        <CategoryIcon icon={category.icon} />
        <span className={styles['name']}>{category.name}</span>
        <span className={styles['figures']}>{figures}</span>
        {actions === undefined ? null : <span className={styles['actions']}>{actions}</span>}
      </div>
      <UsageBar
        label={category.name as CopyText}
        used={spent.amountMinor}
        limit={limit.amountMinor}
        valueText={figures}
        level={BAR_LEVEL[level]}
      />
      <span className={styles['level']}>
        {level === 'ok' ? (
          <Text size="xs" tone="muted">
            {t('ui.finance.budget.left', { amount: formatAmount(remaining) })}
          </Text>
        ) : (
          <Badge tone={level === 'over' ? 'danger' : 'warning'}>
            {level === 'over'
              ? t('ui.finance.budget.over', { amount: formatAmount(remaining) })
              : t('ui.finance.budget.nearly')}
          </Badge>
        )}
      </span>
    </Element>
  );
}
