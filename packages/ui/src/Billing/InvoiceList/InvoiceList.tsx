/**
 * InvoiceList — invoices in a DataTable, newest first by default: date (medium, the catalog's locale), number,
 * amount (Intl currency), status (a Badge in words) and, with `onOpen`, a View button per row for the
 * invoice (the row's header cell, its number, names the row). Its columns are
 * `invoiceColumns()`: a page that needs another column composes DataTable with them.
 */
import { useMemo } from 'react';
import { t } from '../../adapters/strings.ts';
import type { DataTableColumn, InvoiceItem, InvoiceListProps } from '../../types.ts';
import { Button } from '../../Button/Button.tsx';
import { DataTable } from '../../DataTable/DataTable.tsx';
import { invoiceColumns } from './columns.tsx';

export function InvoiceList({ label, invoices, onOpen, canOpen = () => true }: InvoiceListProps) {
  const columns = useMemo<readonly DataTableColumn<InvoiceItem>[]>(
    () =>
      onOpen === undefined
        ? invoiceColumns()
        : [
            ...invoiceColumns(),
            {
              id: 'actions',
              header: t('ui.invoiceList.columns.actions'),
              align: 'end',
              cell: (invoice) =>
                canOpen(invoice) ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    icon="externalLink"
                    iconPosition="end"
                    onClick={() => {
                      onOpen(invoice);
                    }}
                  >
                    {t('ui.invoiceList.view')}
                  </Button>
                ) : null,
            },
          ],
    [onOpen, canOpen],
  );
  return (
    <DataTable
      label={label}
      columns={columns}
      rows={invoices}
      getRowId={(invoice) => invoice.id}
      defaultSort={{ columnId: 'date', direction: 'descending' }}
      empty={{ title: t('ui.invoiceList.empty.title'), description: t('ui.invoiceList.empty.description') }}
    />
  );
}
