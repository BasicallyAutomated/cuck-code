/** TransactionTable's standard columns, exported so a page can compose DataTable with them plus its own. */
import { t } from '../../adapters/strings.ts';
import type { DataTableColumn, TransactionColumn, TransactionRowData } from '../../types.ts';
import { Inline } from '../../Inline/Inline.tsx';
import { formatDate } from '../../lib/dates.ts';
import { CategoryBadge } from '../CategoryBadge/CategoryBadge.tsx';
import { MoneyText } from '../MoneyText/MoneyText.tsx';
import { TransactionPayee } from '../TransactionPayee/TransactionPayee.tsx';

/** Every column, in order. A function: copy is read late. `payeeWithDate` puts the day under the payee (no date column). */
export const transactionColumns = (
  onOpen?: (row: TransactionRowData) => void,
  payeeWithDate = false,
): Readonly<Record<TransactionColumn, DataTableColumn<TransactionRowData>>> => ({
  date: {
    id: 'date',
    header: t('ui.finance.table.date'),
    cell: (row) => <time dateTime={row.date}>{formatDate(row.date)}</time>,
    sortValue: (row) => row.date,
  },
  payee: {
    id: 'payee',
    header: t('ui.finance.table.payee'),
    rowHeader: true,
    cell: (row) => (
      <TransactionPayee
        transaction={row}
        withDate={payeeWithDate}
        {...(onOpen === undefined
          ? {}
          : {
              onOpen: () => {
                onOpen(row);
              },
            })}
      />
    ),
    sortValue: (row) => row.payee,
  },
  category: {
    id: 'category',
    header: t('ui.finance.table.category'),
    cell: (row) =>
      row.splits !== undefined && row.splits.length > 0 ? (
        <Inline gap="1" wrap>
          {row.splits.map((category, index) => (
            <CategoryBadge key={`${category.id}-${String(index)}`} category={category} />
          ))}
        </Inline>
      ) : (
        <CategoryBadge category={row.category} />
      ),
    sortValue: (row) => row.category?.name ?? '',
  },
  account: {
    id: 'account',
    header: t('ui.finance.table.account'),
    cell: (row) => row.accountName ?? '',
    sortValue: (row) => row.accountName ?? '',
  },
  amount: {
    id: 'amount',
    header: t('ui.finance.table.amount'),
    align: 'end',
    cell: (row) => <MoneyText value={row.amount} variant="signed" size="sm" />,
    sortValue: (row) => row.amount.amountMinor,
  },
});

export const TRANSACTION_COLUMNS: readonly TransactionColumn[] = ['date', 'payee', 'category', 'account', 'amount'];
