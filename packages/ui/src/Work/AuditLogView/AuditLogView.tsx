/**
 * AuditLogView — a FilterBar (with an Export menu at its end) over a DataTable of events, then a footer for paging
 * (AuditLogViewProps). Which built-in columns show is `columns`; `extraColumns` add the caller's.
 */
import { useMemo } from 'react';
import { t } from '../../adapters/strings.ts';
import type { AuditColumn, AuditLogViewProps, AuditRow, DataTableColumn } from '../../types.ts';
import { DataTable } from '../../DataTable/DataTable.tsx';
import { Menu } from '../../Menu/Menu.tsx';
import { Spinner } from '../../Spinner/Spinner.tsx';
import { FilterBar } from '../FilterBar/FilterBar.tsx';
import { formatInstant } from '../../lib/instant-format.ts';
import styles from './AuditLogView.module.css';

const ALL_COLUMNS: readonly AuditColumn[] = ['time', 'actor', 'action', 'target', 'ip'];

export function AuditLogView<T extends AuditRow>({
  label,
  rows,
  filters = [],
  onClearFilters,
  columns = ALL_COLUMNS,
  extraColumns = [],
  exportFormats = [],
  onExport,
  exporting = false,
  footer,
  loading = false,
  empty,
}: AuditLogViewProps<T>) {
  const built = useMemo(() => {
    const table: Record<AuditColumn, DataTableColumn<T>> = {
      time: {
        id: 'time',
        header: t('ui.work.audit.time'),
        sortValue: (row) => row.at,
        cell: (row) => <time dateTime={row.at}>{formatInstant(row.at)}</time>,
      },
      actor: {
        id: 'actor',
        header: t('ui.work.audit.actor'),
        sortValue: (row) => row.actorName,
        cell: (row) => row.actorName,
      },
      action: {
        id: 'action',
        header: t('ui.work.audit.action'),
        rowHeader: true,
        sortValue: (row) => row.action,
        cell: (row) => row.action,
      },
      target: {
        id: 'target',
        header: t('ui.work.audit.target'),
        sortValue: (row) => row.target,
        cell: (row) => (
          <span className={styles['target']}>
            <span>{row.target}</span>
            {row.targetKind === undefined ? null : <span className={styles['kind']}>{row.targetKind}</span>}
          </span>
        ),
      },
      ip: { id: 'ip', header: t('ui.work.audit.ip'), cell: (row) => row.ipAddress ?? '' },
    };
    return [...columns.map((id) => table[id]), ...extraColumns];
  }, [columns, extraColumns]);

  const exportMenu =
    onExport === undefined || exportFormats.length === 0 ? undefined : (
      <span className={styles['export']}>
        {exporting ? <Spinner size="sm" label={t('ui.work.audit.export')} /> : null}
        <Menu
          label={t('ui.work.audit.export')}
          variant="secondary"
          align="end"
          items={exportFormats.map((format) => ({
            id: format.id,
            label: format.label,
            icon: 'download' as const,
            disabled: exporting,
            onSelect: () => {
              onExport(format.id);
            },
          }))}
        />
      </span>
    );

  return (
    <div className={styles['audit-log-view']} data-ui="audit-log-view">
      {filters.length === 0 && exportMenu === undefined ? null : (
        <FilterBar
          label={label}
          filters={filters}
          {...(onClearFilters === undefined ? {} : { onClear: onClearFilters })}
          {...(exportMenu === undefined ? {} : { actions: exportMenu })}
        />
      )}
      <DataTable
        label={label}
        columns={built}
        rows={rows}
        getRowId={(row) => row.id}
        loading={loading}
        {...(empty === undefined ? {} : { empty })}
      />
      {footer}
    </div>
  );
}
