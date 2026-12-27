/**
 * TransactionTable — transactions in a DataTable, newest first by default: date, payee (the row header, a button
 * with `onOpen`), category, account and the signed amount; `selection` adds row checkboxes for bulk actions. Its
 * columns are `transactionColumns()`.
 */
import { useMemo } from 'react';
import { t } from '../../adapters/strings.ts';
import type { TransactionTableProps } from '../../types.ts';
import { DataTable } from '../../DataTable/DataTable.tsx';
import { TRANSACTION_COLUMNS, transactionColumns } from './columns.tsx';

export function TransactionTable({
  label,
  rows,
  columns = TRANSACTION_COLUMNS,
  selection,
  onOpen,
  loading = false,
  empty,
  maxHeight,
}: TransactionTableProps) {
  const built = useMemo(() => {
    const table = transactionColumns(onOpen, !columns.includes('date'));
    return columns.map((id) => table[id]);
  }, [columns, onOpen]);
  return (
    <DataTable
      label={label}
      columns={built}
      rows={rows}
      getRowId={(row) => row.id}
      {...(columns.includes('date') ? { defaultSort: { columnId: 'date', direction: 'descending' } as const } : {})}
      loading={loading}
      empty={
        empty ?? { title: t('ui.finance.table.empty.title'), description: t('ui.finance.table.empty.description') }
      }
      {...(selection === undefined ? {} : { selection })}
      {...(maxHeight === undefined ? {} : { maxHeight })}
    />
  );
}
