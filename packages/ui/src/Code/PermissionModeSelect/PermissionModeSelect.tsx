/**
 * PermissionModeSelect — an agent session's permission mode as a Select, each mode in PermissionModeBadge's words.
 * A `value` outside `modes` (a session started in bypass by a host that allows it) stays on offer, so the select
 * never shows a mode the session is not in.
 */
import { t } from '../../adapters/strings.ts';
import type { PermissionMode } from '../../contract/app-contract.generated.ts';
import type { PermissionModeSelectProps, SelectOption } from '../../types.ts';
import { Select } from '../../Select/Select.tsx';

/** The modes a picker offers by default (bypass only where a host allows it, and its caller opts in). */
const DEFAULT_PERMISSION_MODES: readonly PermissionMode[] = ['ask', 'acceptEdits', 'plan'];

export function PermissionModeSelect({
  label,
  value,
  onChange,
  modes = DEFAULT_PERMISSION_MODES,
  hideLabel,
  description,
  disabled,
  id,
}: PermissionModeSelectProps) {
  const offered = modes.includes(value) ? modes : [...modes, value];
  const options: readonly SelectOption<PermissionMode>[] = offered.map((mode) => ({
    value: mode,
    label: t(`ui.code.chrome.mode.${mode}`),
  }));
  return (
    <Select
      label={label}
      value={value}
      options={options}
      onChange={onChange}
      {...(hideLabel === undefined ? {} : { hideLabel })}
      {...(description === undefined ? {} : { description })}
      {...(disabled === undefined ? {} : { disabled })}
      {...(id === undefined ? {} : { id })}
    />
  );
}
