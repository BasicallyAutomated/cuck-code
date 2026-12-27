/**
 * Chip — a pill with a value and, when removable, its own small × button (an IconButton named "Remove {label}" by
 * default). TagInput and the multiple Combobox draw their chips with the same stylesheet.
 */
import { t } from '../adapters/strings.ts';
import type { ChipProps } from '../types.ts';
import { Icon } from '../Icon/Icon.tsx';
import { IconButton } from '../IconButton/IconButton.tsx';
import { cx } from '../lib/cx.ts';
import hidden from '../primitives/visually-hidden.module.css';
import styles from './Chip.module.css';

export function Chip({ label, icon, onRemove, removeLabel, disabled = false, invalid, detail }: ChipProps) {
  return (
    <span
      className={cx(
        styles['chip'],
        onRemove !== undefined && styles['removable'],
        invalid !== undefined && styles['invalid'],
      )}
      data-ui="chip"
      data-disabled={disabled ? '' : undefined}
    >
      {invalid !== undefined ? (
        <Icon name="warning" size="sm" />
      ) : icon !== undefined ? (
        <Icon name={icon} size="sm" />
      ) : null}
      <span className={styles['label']}>
        {label}
        {detail === undefined ? null : <span className={styles['detail']}> {detail}</span>}
        {invalid === undefined ? null : <span className={hidden['visually-hidden']}>, {invalid}</span>}
      </span>
      {onRemove !== undefined ? (
        <span className={styles['remove']}>
          <IconButton
            icon="close"
            size="sm"
            label={removeLabel ?? t('ui.chip.remove', { label })}
            tooltip={false}
            disabled={disabled}
            onClick={onRemove}
          />
        </span>
      ) : null}
    </span>
  );
}
