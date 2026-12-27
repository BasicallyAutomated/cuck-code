/** FilterBar — filters from `FilterSpec`s in a wrapping, named row; Clear, end actions, a polite count (FilterBarProps). */
import { lazy, Suspense } from 'react';
import { t } from '../../adapters/strings.ts';
import type { FilterBarProps, FilterSpec } from '../../types.ts';
import { Button } from '../../Button/Button.tsx';
import { DateRangePicker } from '../../DateRangePicker/DateRangePicker.tsx';
import { SegmentedControl } from '../../SegmentedControl/SegmentedControl.tsx';
import { Select } from '../../Select/Select.tsx';
import { TextField } from '../../TextField/TextField.tsx';
import { cx } from '../../lib/cx.ts';
import { LAZY_PENDING } from '../../lib/lazy-pending.ts';
import styles from './FilterBar.module.css';

// The number range's two NumberFields load only for a bar that has one (most bars have none).
const NumberRangeFilter = lazy(() =>
  import('./NumberRangeFilter.tsx').then((module) => ({ default: module.NumberRangeFilter })),
);

const FILTER_CLASS = {
  search: 'search',
  select: 'select',
  segmented: 'segmented',
  dateRange: 'date-range',
  numberRange: 'number-range',
} as const;

function FilterControl({ filter }: { readonly filter: FilterSpec }) {
  switch (filter.kind) {
    case 'search':
      return (
        <TextField
          type="search"
          label={filter.label}
          value={filter.value}
          onChange={filter.onChange}
          {...(filter.placeholder === undefined ? {} : { placeholder: filter.placeholder })}
        />
      );
    case 'select':
      return <Select label={filter.label} value={filter.value} options={filter.options} onChange={filter.onChange} />;
    case 'segmented':
      return (
        <SegmentedControl
          label={filter.label}
          value={filter.value}
          options={filter.options}
          onChange={filter.onChange}
        />
      );
    case 'dateRange':
      return <DateRangePicker label={filter.label} value={filter.value} onChange={filter.onChange} />;
    case 'numberRange':
      return (
        <Suspense fallback={<span {...LAZY_PENDING} hidden />}>
          <NumberRangeFilter filter={filter} />
        </Suspense>
      );
  }
}

export function FilterBar({ label, filters, onClear, clearLabel, actions, summary }: FilterBarProps) {
  return (
    <div className={styles['filter-bar']} role="group" aria-label={label} data-ui="filter-bar">
      {filters.map((filter) => (
        <div key={filter.id} className={cx(styles['filter'], styles[FILTER_CLASS[filter.kind]])}>
          <FilterControl filter={filter} />
        </div>
      ))}
      {onClear === undefined ? null : (
        <Button variant="ghost" onClick={onClear}>
          {clearLabel ?? t('ui.work.filters.clear')}
        </Button>
      )}
      {actions === undefined ? null : <div className={styles['actions']}>{actions}</div>}
      {summary === undefined ? null : (
        <p className={styles['summary']} role="status">
          {summary}
        </p>
      )}
    </div>
  );
}
