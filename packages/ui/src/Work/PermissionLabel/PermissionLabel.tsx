/**
 * PermissionLabel — a permission's name, what it does and what it needs ("Needs View projects"), stacked
 * (PermissionLabelProps). Text only: the row header of a PermissionMatrix, or a label beside a toggle.
 */
import { t } from '../../adapters/strings.ts';
import type { PermissionLabelProps } from '../../types.ts';
import { formatNames } from '../../Chat/format.ts';
import { Icon } from '../../Icon/Icon.tsx';
import styles from './PermissionLabel.module.css';

export function PermissionLabel({ label, description, needs = [], id }: PermissionLabelProps) {
  return (
    <span className={styles['permission-label']} data-ui="permission-label">
      <span className={styles['name']} {...(id === undefined ? {} : { id })}>
        {label}
      </span>
      {description === undefined ? null : <span className={styles['description']}>{description}</span>}
      {needs.length === 0 ? null : (
        <span className={styles['needs']}>
          <Icon name="link" size="sm" />
          {t('ui.work.permissions.needs', { permissions: formatNames(needs) })}
        </span>
      )}
    </span>
  );
}
