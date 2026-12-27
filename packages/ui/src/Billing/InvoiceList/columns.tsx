/** InvoiceList's standard columns, exported so a page can compose DataTable with them plus its own. */
import { t } from '../../adapters/strings.ts';
import { LOCALE } from '../../strings/locale.ts';
import type { DataTableColumn, InvoiceItem, Tone } from '../../types.ts';
import { Badge } from '../../Badge/Badge.tsx';
import { formatMoney } from '../format.ts';

const STATUS_TONE: Readonly<Record<InvoiceItem['status'], Tone>> = {
  paid: 'success',
  open: 'warning',
  void: 'neutral',
  uncollectible: 'danger',
};

const dateFormat = new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium' });

/** The standard columns: date (sortable), number (the row header), amount, status. A function: copy is read late. */
export const invoiceColumns = (): readonly DataTableColumn<InvoiceItem>[] => [
  {
    id: 'date',
    header: t('ui.invoiceList.columns.date'),
    cell: (invoice) => dateFormat.format(new Date(invoice.issuedAt)),
    sortValue: (invoice) => invoice.issuedAt,
  },
  {
    id: 'number',
    header: t('ui.invoiceList.columns.number'),
    cell: (invoice) => invoice.number,
    rowHeader: true,
  },
  {
    id: 'amount',
    header: t('ui.invoiceList.columns.amount'),
    cell: (invoice) => formatMoney(invoice.total),
    align: 'end',
  },
  {
    id: 'status',
    header: t('ui.invoiceList.columns.status'),
    cell: (invoice) => <Badge tone={STATUS_TONE[invoice.status]}>{t(`ui.invoiceList.status.${invoice.status}`)}</Badge>,
  },
];
