/**
 * DataTable — the Table parts with behaviour, following the WAI-ARIA APG sortable table: a sortable column's
 * header holds a button named by the column (its glyph is decorative), and the sorted column's header carries
 * `aria-sort`. Activating the button sorts ascending, then flips the direction. Row selection adds a first column
 * of checkboxes (Base UI Checkbox, each named by `selection.rowLabel`) under a select-all checkbox that is mixed
 * while some rows are selected. Every control is a native button in the tab order, so the table needs no
 * roving focus: Tab moves through sort buttons and checkboxes, Space/Enter acts.
 *
 * With `maxHeight` the region scrolls both ways and the header row sticks to its top. `loading` draws skeleton rows
 * (the table is aria-busy and named "Loading …"); no rows draws `empty` across the whole body.
 */
import { Checkbox as BaseCheckbox } from '@base-ui/react/checkbox';
import { useMemo, useState, type ReactNode } from 'react';
import { t } from '../adapters/strings.ts';
import type { CopyText } from '../strings/copy-text.ts';
import { LOCALE } from '../strings/locale.ts';
import type { DataTableColumn, DataTableProps, DataTableSort, IconName } from '../types.ts';
import { EmptyState } from '../EmptyState/EmptyState.tsx';
import { Icon } from '../Icon/Icon.tsx';
import { cx } from '../lib/cx.ts';
import { Pressable } from '../primitives/Pressable.tsx';
import { Skeleton } from '../Skeleton/Skeleton.tsx';
import { TableBase, TableBody, TableCellBase, TableHead, TableRowBase } from '../Table/Table.tsx';
import checkbox from '../Checkbox/Checkbox.module.css';
import styles from './DataTable.module.css';

const collator = new Intl.Collator(LOCALE, { numeric: true, sensitivity: 'base' });

/** Placeholder rows while loading: enough to suggest a table without promising a count. */
const SKELETON_ROWS = 4;

function compare(a: number | string, b: number | string): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return collator.compare(String(a), String(b));
}

function sortRows<T>(rows: readonly T[], columns: readonly DataTableColumn<T>[], sort: DataTableSort | null) {
  const sortValue = sort === null ? undefined : columns.find((column) => column.id === sort.columnId)?.sortValue;
  if (sort === null || sortValue === undefined) return rows;
  const sign = sort.direction === 'ascending' ? 1 : -1;
  // A stable sort over copies: equal values keep the caller's order.
  return [...rows].sort((a, b) => sign * compare(sortValue(a), sortValue(b)));
}

function SelectBox({
  label,
  checked,
  indeterminate = false,
  disabled = false,
  onChange,
}: {
  readonly label: CopyText;
  readonly checked: boolean;
  readonly indeterminate?: boolean;
  readonly disabled?: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  return (
    <BaseCheckbox.Root
      checked={checked}
      indeterminate={indeterminate}
      disabled={disabled}
      onCheckedChange={(next) => {
        onChange(next);
      }}
      nativeButton
      render={
        <Pressable appearance="control" inset aria-label={label} data-ui="checkbox" className={checkbox['box']} />
      }
    >
      <BaseCheckbox.Indicator className={checkbox['indicator']}>
        <Icon name={indeterminate ? 'indeterminate' : 'check'} size="sm" />
      </BaseCheckbox.Indicator>
    </BaseCheckbox.Root>
  );
}

function sortIcon(direction: DataTableSort['direction'] | undefined): IconName {
  if (direction === undefined) return 'sort';
  return direction === 'ascending' ? 'arrowUp' : 'arrowDown';
}

export function DataTable<T>({
  label,
  columns,
  rows,
  getRowId,
  sort: controlledSort,
  defaultSort,
  onSortChange,
  selection,
  loading = false,
  empty,
  maxHeight,
}: DataTableProps<T>) {
  const [ownSort, setOwnSort] = useState<DataTableSort | null>(defaultSort ?? null);
  const sort = controlledSort === undefined ? ownSort : controlledSort;
  const sorted = useMemo(() => sortRows(rows, columns, sort), [rows, columns, sort]);
  const columnCount = columns.length + (selection === undefined ? 0 : 1);

  const toggleSort = (columnId: string): void => {
    const next: DataTableSort = {
      columnId,
      direction: sort?.columnId === columnId && sort.direction === 'ascending' ? 'descending' : 'ascending',
    };
    if (controlledSort === undefined) setOwnSort(next);
    onSortChange?.(next);
  };

  const rowIds = sorted.map(getRowId);
  const selectedCount = selection === undefined ? 0 : rowIds.filter((id) => selection.selectedIds.has(id)).length;
  const allSelected = rowIds.length > 0 && selectedCount === rowIds.length;

  const setSelected = (id: string, on: boolean): void => {
    if (selection === undefined) return;
    const next = new Set(selection.selectedIds);
    if (on) next.add(id);
    else next.delete(id);
    selection.onChange(next);
  };

  const setAll = (on: boolean): void => {
    if (selection === undefined) return;
    const next = new Set(selection.selectedIds);
    for (const id of rowIds) {
      if (on) next.add(id);
      else next.delete(id);
    }
    selection.onChange(next);
  };

  let body: ReactNode;
  if (loading) {
    body = Array.from({ length: SKELETON_ROWS }, (_, index) => (
      // Placeholder rows have no identity beyond their position.
      <TableRowBase key={index}>
        {Array.from({ length: columnCount }, (_unused, cell) => (
          <TableCellBase key={cell}>
            <Skeleton size="sm" />
          </TableCellBase>
        ))}
      </TableRowBase>
    ));
  } else if (sorted.length === 0) {
    body = (
      <TableRowBase>
        <TableCellBase colSpan={columnCount} className={styles['empty']}>
          {empty === undefined ? null : <EmptyState {...empty} />}
        </TableCellBase>
      </TableRowBase>
    );
  } else {
    body = sorted.map((row, index) => {
      const id = rowIds[index] ?? getRowId(row);
      const selected = selection?.selectedIds.has(id) === true;
      return (
        <TableRowBase key={id} selected={selected} className={styles['row']}>
          {selection === undefined ? null : (
            <TableCellBase className={styles['select']}>
              <SelectBox
                label={selection.rowLabel(row)}
                checked={selected}
                onChange={(on) => {
                  setSelected(id, on);
                }}
              />
            </TableCellBase>
          )}
          {columns.map((column) => (
            <TableCellBase key={column.id} header={column.rowHeader === true} align={column.align ?? 'start'}>
              {column.cell(row)}
            </TableCellBase>
          ))}
        </TableRowBase>
      );
    });
  }

  return (
    <TableBase
      label={label}
      tableLabel={loading ? t('ui.dataTable.loading', { label }) : label}
      busy={loading || undefined}
      scrollerClassName={cx(styles['scroller'], maxHeight !== undefined && styles[`max-${maxHeight}`])}
    >
      <TableHead>
        <TableRowBase>
          {selection === undefined ? null : (
            <TableCellBase header className={cx(styles['select'], styles['sticky'])}>
              <SelectBox
                label={t('ui.dataTable.selectAll')}
                checked={allSelected}
                indeterminate={selectedCount > 0 && !allSelected}
                onChange={setAll}
                disabled={rowIds.length === 0}
              />
            </TableCellBase>
          )}
          {columns.map((column) => {
            const direction = sort?.columnId === column.id ? sort.direction : undefined;
            return (
              <TableCellBase
                key={column.id}
                header
                align={column.align ?? 'start'}
                className={styles['sticky']}
                aria-sort={column.sortValue === undefined ? undefined : direction}
              >
                {column.sortValue === undefined ? (
                  column.header
                ) : (
                  <Pressable
                    appearance="bare"
                    inset
                    data-ui="data-table-sort"
                    className={cx(styles['sort'], direction !== undefined && styles['sorted'])}
                    onClick={() => {
                      toggleSort(column.id);
                    }}
                  >
                    <span>{column.header}</span>
                    <span className={styles['sort-icon']}>
                      <Icon name={sortIcon(direction)} size="sm" />
                    </span>
                  </Pressable>
                )}
              </TableCellBase>
            );
          })}
        </TableRowBase>
      </TableHead>
      <TableBody>{body}</TableBody>
    </TableBase>
  );
}
