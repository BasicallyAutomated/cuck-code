/**
 * ModerationQueue — the FilterBar, then (while rows are selected) the bulk ActionBar with the count, then the
 * DataTable of cases with row selection and sortable built-in columns from a registry (`columns` picks them,
 * `extraColumns` adds the caller's), then the footer. A case's title is a button that opens it; severity sorts by
 * rank, the age by deadline.
 */
import { useMemo } from 'react';
import { t } from '../../adapters/strings.ts';
import type {
  DataTableColumn,
  ModerationQueueColumn,
  ModerationQueueItem,
  ModerationQueueProps,
  ModerationSeverity,
} from '../../types.ts';
import { ActionBar } from '../../ActionBar/ActionBar.tsx';
import { Badge } from '../../Badge/Badge.tsx';
import { DataTable } from '../../DataTable/DataTable.tsx';
import { formatCount, pluralForm } from '../../lib/count.ts';
import { Pressable } from '../../primitives/Pressable.tsx';
import { Text } from '../../Text/Text.tsx';
import { FilterBar } from '../../Work/FilterBar/FilterBar.tsx';
import { CaseAge } from '../CaseAge/CaseAge.tsx';
import { SeverityBadge } from '../SeverityBadge/SeverityBadge.tsx';
import styles from './ModerationQueue.module.css';

const ALL_COLUMNS: readonly ModerationQueueColumn[] = ['case', 'severity', 'reasons', 'reports', 'status', 'age'];

const RANK: Readonly<Record<ModerationSeverity, number>> = { low: 0, medium: 1, high: 2, critical: 3 };

export function ModerationQueue<T extends ModerationQueueItem>({
  label,
  rows,
  filters,
  onClearFilters,
  onOpen,
  columns = ALL_COLUMNS,
  extraColumns = [],
  selectedIds,
  onSelectionChange,
  bulkActions = [],
  empty,
  loading = false,
  footer,
  now,
}: ModerationQueueProps<T>) {
  const built = useMemo(() => {
    const table: Record<ModerationQueueColumn, DataTableColumn<T>> = {
      case: {
        id: 'case',
        header: t('ui.moderation.queue.case'),
        rowHeader: true,
        sortValue: (row) => row.title,
        cell: (row) => (
          <span className={styles['case']}>
            <Pressable
              appearance="bare"
              data-ui="pressable"
              className={styles['open']}
              aria-label={t('ui.moderation.queue.open', { title: row.title })}
              onClick={() => {
                onOpen(row);
              }}
            >
              {row.title}
            </Pressable>
            <Text size="xs" tone="muted">
              {row.subject === undefined
                ? row.kind
                : `${row.kind} · ${t('ui.moderation.queue.about', { name: row.subject })}`}
            </Text>
            {row.excerpt === undefined || row.excerpt === '' ? null : (
              <Text size="xs" tone="subtle" truncate={2}>
                {row.excerpt}
              </Text>
            )}
          </span>
        ),
      },
      severity: {
        id: 'severity',
        header: t('ui.moderation.queue.severity'),
        sortValue: (row) => RANK[row.severity],
        cell: (row) => <SeverityBadge severity={row.severity} />,
      },
      reasons: {
        id: 'reasons',
        header: t('ui.moderation.queue.reasons'),
        sortValue: (row) => row.reasons,
        cell: (row) => row.reasons,
      },
      reports: {
        id: 'reports',
        header: t('ui.moderation.queue.reports'),
        align: 'end',
        sortValue: (row) => row.reportCount,
        cell: (row) => row.reportCount,
      },
      status: {
        id: 'status',
        header: t('ui.moderation.queue.status'),
        sortValue: (row) => row.status.label,
        cell: (row) => (
          <Badge {...(row.status.tone === undefined ? {} : { tone: row.status.tone })}>{row.status.label}</Badge>
        ),
      },
      age: {
        id: 'age',
        header: t('ui.moderation.queue.age'),
        sortValue: (row) => row.dueAt,
        cell: (row) => (
          <CaseAge
            since={row.reportedAt}
            dueAt={row.dueAt}
            closed={row.closed}
            {...(now === undefined ? {} : { now })}
          />
        ),
      },
    };
    return [...columns.map((id) => table[id]), ...extraColumns];
  }, [columns, extraColumns, onOpen, now]);

  const selected = selectedIds?.size ?? 0;
  const selectable = selectedIds !== undefined && onSelectionChange !== undefined;

  return (
    <div className={styles['queue']} data-ui="moderation-queue">
      <FilterBar
        label={label}
        filters={filters}
        {...(onClearFilters === undefined ? {} : { onClear: onClearFilters })}
      />
      {selectable && selected > 0 && bulkActions.length > 0 ? (
        <div className={styles['bulk']} data-ui="moderation-queue-bulk">
          <Text size="sm" weight="semibold">
            {t(`ui.moderation.queue.selected.${pluralForm(selected)}`, { count: formatCount(selected) })}
          </Text>
          <ActionBar label={t('ui.moderation.queue.bulk')} actions={bulkActions} />
        </div>
      ) : null}
      <DataTable
        label={label}
        columns={built}
        rows={rows}
        getRowId={(row) => row.id}
        loading={loading}
        empty={empty}
        defaultSort={{ columnId: 'age', direction: 'ascending' }}
        {...(selectable
          ? {
              selection: {
                selectedIds,
                onChange: onSelectionChange,
                rowLabel: (row: T) => t('ui.moderation.queue.select', { title: row.title }),
              },
            }
          : {})}
      />
      {footer}
    </div>
  );
}
