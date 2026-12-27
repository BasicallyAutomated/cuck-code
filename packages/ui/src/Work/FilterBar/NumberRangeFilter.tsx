/**
 * A FilterBar's `numberRange` control: "{label} from" and "{label} to" NumberFields side by side. Its own chunk, loaded
 * by FilterBar only when a bar has such a filter, so the bars without one (the audit log, members) do not carry the
 * number field.
 */
import { t } from '../../adapters/strings.ts';
import type { FilterSpec } from '../../types.ts';
import { NumberField } from '../../NumberField/NumberField.tsx';
import styles from './FilterBar.module.css';

export function NumberRangeFilter({ filter }: { readonly filter: Extract<FilterSpec, { kind: 'numberRange' }> }) {
  return (
    <span className={styles['range']}>
      {(['min', 'max'] as const).map((end) => (
        <span key={end} className={styles['range-end']}>
          <NumberField
            label={t(end === 'min' ? 'ui.work.filters.rangeFrom' : 'ui.work.filters.rangeTo', { label: filter.label })}
            value={filter.value[end]}
            min={0}
            {...(filter.format === undefined ? {} : { format: filter.format })}
            {...(filter.step === undefined ? {} : { step: filter.step })}
            onChange={(value) => {
              filter.onChange({ ...filter.value, [end]: value });
            }}
          />
        </span>
      ))}
    </span>
  );
}
