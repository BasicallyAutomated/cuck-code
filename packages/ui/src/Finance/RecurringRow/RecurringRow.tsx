/**
 * RecurringRow — a repeating payment as a ListRow: CategoryIcon, payee, a kind badge, "Monthly · Due Oct 30" and the
 * signed amount at the end. Composes only library parts; put it in a RowList.
 */
import { t } from '../../adapters/strings.ts';
import type { MetaItem, RecurringRowProps } from '../../types.ts';
import { Badge } from '../../Badge/Badge.tsx';
import { formatDate } from '../../lib/dates.ts';
import { ListRow } from '../../ListRow/ListRow.tsx';
import { CategoryIcon } from '../CategoryIcon/CategoryIcon.tsx';
import { MoneyText } from '../MoneyText/MoneyText.tsx';

export function RecurringRow({ payee, category, amount, cadenceLabel, dueDate, badge, as = 'li' }: RecurringRowProps) {
  const meta: MetaItem[] = [
    ...(cadenceLabel === undefined ? [] : [{ id: 'cadence', icon: 'recurring' as const, label: cadenceLabel }]),
    { id: 'due', icon: 'calendar', label: t('ui.finance.recurring.due', { date: formatDate(dueDate) }) },
    ...(category === null ? [] : [{ id: 'category', label: category.name }]),
  ];
  return (
    <ListRow
      as={as}
      title={payee}
      leading={<CategoryIcon icon={category?.icon ?? null} size="md" />}
      meta={meta}
      {...(badge === undefined ? {} : { badges: <Badge tone={badge.tone ?? 'neutral'}>{badge.label}</Badge> })}
      trailing={<MoneyText value={amount} variant="signed" />}
    />
  );
}
