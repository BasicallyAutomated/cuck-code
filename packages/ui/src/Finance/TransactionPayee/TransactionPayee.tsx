/**
 * TransactionPayee — a transaction's head cell: CategoryIcon, the payee (a bare button with `onOpen`, underlined on
 * hover) and icon-led facts that also say what they mean: Pending, Split, Has notes, N receipts.
 */
import { t } from '../../adapters/strings.ts';
import type { MetaItem, TransactionPayeeProps } from '../../types.ts';
import { formatCount, pluralForm } from '../../lib/count.ts';
import { formatDate } from '../../lib/dates.ts';
import { MetaLine } from '../../MetaLine/MetaLine.tsx';
import { Pressable } from '../../primitives/Pressable.tsx';
import { CategoryIcon } from '../CategoryIcon/CategoryIcon.tsx';
import styles from './TransactionPayee.module.css';

export function TransactionPayee({ transaction, onOpen, withDate = false }: TransactionPayeeProps) {
  const receipts = transaction.receiptCount ?? 0;
  const split = (transaction.splits?.length ?? 0) > 0;
  const facts: MetaItem[] = [
    ...(withDate ? [{ id: 'date', label: formatDate(transaction.date) }] : []),
    ...(transaction.pending === true
      ? [{ id: 'pending', icon: 'clock' as const, label: t('ui.finance.transaction.pending') }]
      : []),
    ...(split ? [{ id: 'split', icon: 'split' as const, label: t('ui.finance.transaction.split') }] : []),
    ...(transaction.hasNotes === true
      ? [
          {
            id: 'notes',
            icon: 'edit' as const,
            label: '',
            accessibleLabel: t('ui.finance.transaction.notes'),
          },
        ]
      : []),
    ...(receipts > 0
      ? [
          {
            id: 'receipts',
            icon: 'receipt' as const,
            label: formatCount(receipts),
            accessibleLabel: t(`ui.finance.transaction.receipts.${pluralForm(receipts)}`, {
              count: formatCount(receipts),
            }),
          },
        ]
      : []),
  ];
  return (
    <span className={styles['transaction-payee']} data-ui="transaction-payee">
      <CategoryIcon icon={split ? 'other' : (transaction.category?.icon ?? null)} />
      <span className={styles['text']}>
        {onOpen === undefined ? (
          <span className={styles['payee']}>{transaction.payee}</span>
        ) : (
          <Pressable appearance="bare" data-ui="pressable" className={styles['open']} onClick={onOpen}>
            {transaction.payee}
          </Pressable>
        )}
        {facts.length === 0 ? null : <MetaLine items={facts} separator="none" />}
      </span>
    </span>
  );
}
