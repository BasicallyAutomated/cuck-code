/**
 * PermissionControl — Allow / Ask / Never as a SegmentedControl (group semantics, roving arrow keys). `disabled`
 * keeps the control in place but ignores a pick while a change is being saved.
 */
import { t } from '../adapters/strings.ts';
import type { PermissionControlProps, PermissionValue, SegmentedOption } from '../types.ts';
import { SegmentedControl } from '../SegmentedControl/SegmentedControl.tsx';

const VALUES = ['allow', 'ask', 'deny'] as const satisfies readonly PermissionValue[];

export function PermissionControl({ value, onChange, label, disabled = false, labels }: PermissionControlProps) {
  const options: SegmentedOption<PermissionValue>[] = VALUES.map((option) => ({
    value: option,
    label: labels?.[option] ?? t(`ui.permission.${option}`),
  }));
  return (
    <span data-ui="permission-control">
      <SegmentedControl<PermissionValue>
        label={label}
        value={value}
        options={options}
        onChange={(next) => {
          if (!disabled) onChange(next);
        }}
      />
    </span>
  );
}
