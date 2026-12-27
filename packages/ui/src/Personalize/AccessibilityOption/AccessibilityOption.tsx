/**
 * AccessibilityOption — one accessibility setting (props and when to use it: ../../types.ts), framed as a SettingRow
 * so it lines up with every other settings row: the icon, then the control (a Switch, or the label over a
 * SegmentedControl), the status line under it, and the description, which describes the control.
 */
import type { AccessibilityOptionProps } from '../../types.ts';
import { Icon } from '../../Icon/Icon.tsx';
import { SegmentedControl } from '../../SegmentedControl/SegmentedControl.tsx';
import { SettingRow } from '../../SettingRow/SettingRow.tsx';
import { Switch } from '../../Switch/Switch.tsx';
import styles from './AccessibilityOption.module.css';

export function AccessibilityOption({ icon, label, description, control, status }: AccessibilityOptionProps) {
  return (
    <SettingRow {...(description === undefined ? {} : { description })}>
      <div className={styles['accessibility-option']} data-ui="accessibility-option">
        {icon === undefined ? null : (
          <span className={styles['icon']} aria-hidden="true">
            <Icon name={icon} />
          </span>
        )}
        <div className={styles['main']}>
          {control.kind === 'switch' ? (
            <Switch label={label} checked={control.checked} onChange={control.onChange} />
          ) : (
            <div className={styles['choice']}>
              {/* The visible name of the segments, which carry the same words as their group's name. */}
              <span className={styles['label']} aria-hidden="true">
                {label}
              </span>
              <SegmentedControl
                label={label}
                value={control.value}
                options={control.options}
                onChange={control.onChange}
              />
            </div>
          )}
          {status === undefined ? null : (
            <p className={styles['status']} role="status">
              {status}
            </p>
          )}
        </div>
      </div>
    </SettingRow>
  );
}
