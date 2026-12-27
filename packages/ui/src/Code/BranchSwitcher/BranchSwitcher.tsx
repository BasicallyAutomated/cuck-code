/**
 * BranchSwitcher — a Select of the branches (the current one chosen; picking another calls `onSwitch`) and, with
 * `onCreate`, a New branch button beside it. A detached HEAD shows "No branch" as the chosen option.
 */
import { t } from '../../adapters/strings.ts';
import type { CopyText } from '../../strings/copy-text.ts';
import type { BranchSwitcherProps, SelectOption } from '../../types.ts';
import { IconButton } from '../../IconButton/IconButton.tsx';
import { Select } from '../../Select/Select.tsx';
import styles from './BranchSwitcher.module.css';

/** The option a detached HEAD selects (never a branch name: git refuses an empty one). */
const NONE = '';

export function BranchSwitcher({
  label,
  branches,
  current,
  onSwitch,
  onCreate,
  disabled = false,
}: BranchSwitcherProps) {
  const options: readonly SelectOption<string>[] = [
    ...(current === null ? [{ value: NONE, label: t('ui.codeWorkspace.branch.none') }] : []),
    // Branch names are data, shown as they are.
    ...branches.map((name) => ({ value: name, label: name as CopyText })),
  ];
  return (
    <div className={styles['branch-switcher']} data-ui="branch-switcher">
      <div className={styles['select']}>
        <Select
          label={label ?? t('ui.codeWorkspace.branch.label')}
          value={current ?? NONE}
          options={options}
          disabled={disabled}
          onChange={(name) => {
            if (name !== NONE && name !== current) onSwitch(name);
          }}
        />
      </div>
      {onCreate === undefined ? null : (
        <IconButton icon="plus" label={t('ui.codeWorkspace.branch.create')} disabled={disabled} onClick={onCreate} />
      )}
    </div>
  );
}
