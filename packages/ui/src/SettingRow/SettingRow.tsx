/**
 * SettingRow — one row of a SettingsSection: the control (with its own label) and optional help text.
 * The help text describes the row's library form controls (aria-describedby, through
 * ../lib/inherited-description.ts), so it is announced with the control, not only in reading order.
 * Content that is not a library form control (plain text, shortcut lists) is simply read before it.
 */
import { useId } from 'react';
import type { SettingRowProps } from '../types.ts';
import { InheritedDescriptionContext } from '../lib/inherited-description.ts';
import styles from './SettingRow.module.css';

export function SettingRow({ children, description }: SettingRowProps) {
  const descriptionId = useId();
  const described = description !== undefined;
  return (
    <div className={styles['row']}>
      <InheritedDescriptionContext value={described ? descriptionId : undefined}>
        <div className={styles['control']}>{children}</div>
      </InheritedDescriptionContext>
      {described ? (
        <p id={descriptionId} className={styles['description']}>
          {description}
        </p>
      ) : null}
    </div>
  );
}
