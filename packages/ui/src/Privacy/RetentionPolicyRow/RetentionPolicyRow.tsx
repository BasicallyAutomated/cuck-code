/**
 * RetentionPolicyRow — how long one kind of data is kept (props and when to use it: ../../types.ts): a SettingRow
 * with a Select of periods, or, when a policy above the user's decides (`lockedBy`), the chosen period as text with
 * who set it, read in order (name, value, who set it, description). While a change saves, the Select waits.
 */
import { useId } from 'react';
import type { RetentionPolicyRowProps } from '../../types.ts';
import { Badge } from '../../Badge/Badge.tsx';
import { Select } from '../../Select/Select.tsx';
import { SettingRow } from '../../SettingRow/SettingRow.tsx';
import styles from './RetentionPolicyRow.module.css';

export function RetentionPolicyRow({
  title,
  description,
  value,
  options,
  onChange,
  lockedBy,
  pending = false,
}: RetentionPolicyRowProps) {
  const titleId = useId();
  if (lockedBy !== undefined) {
    const shown = options.find((option) => option.value === value)?.label ?? value;
    return (
      <div className={styles['retention-policy-row']} data-ui="retention-policy-row" data-locked="">
        <SettingRow {...(description === undefined ? {} : { description })}>
          <div className={styles['locked']} role="group" aria-labelledby={titleId}>
            <span id={titleId} className={styles['title']}>
              {title}
            </span>
            <span className={styles['value']}>
              <span>{shown}</span>
              <Badge tone="neutral">{lockedBy}</Badge>
            </span>
          </div>
        </SettingRow>
      </div>
    );
  }
  return (
    <div className={styles['retention-policy-row']} data-ui="retention-policy-row">
      <SettingRow>
        <Select
          label={title}
          {...(description === undefined ? {} : { description })}
          value={value}
          options={options}
          disabled={pending}
          onChange={onChange}
        />
      </SettingRow>
    </div>
  );
}
