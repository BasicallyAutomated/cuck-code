/**
 * Checkbox — Base UI's checkbox state machine rendered through Pressable (`<button role="checkbox">`, so it
 * shares the focus ring and states of every other control) with its label, description and error from
 * FieldBase. Base UI keeps a hidden native input in sync for forms.
 */
import { Checkbox as BaseCheckbox } from '@base-ui/react/checkbox';
import type { CheckboxProps } from '../types.ts';
import { Icon } from '../Icon/Icon.tsx';
import { FieldBase } from '../primitives/FieldBase.tsx';
import { Pressable } from '../primitives/Pressable.tsx';
import styles from './Checkbox.module.css';

export function Checkbox({
  label,
  hideLabel,
  description,
  error,
  disabled,
  required,
  id,
  checked,
  onChange,
  indeterminate = false,
}: CheckboxProps) {
  return (
    <FieldBase
      data-ui="checkbox-field"
      placement="inline"
      label={label}
      hideLabel={hideLabel}
      description={description}
      error={error}
      disabled={disabled}
      required={required}
      id={id}
    >
      {({ id: controlId, disabled: controlDisabled, required: controlRequired, ...aria }) => (
        <BaseCheckbox.Root
          id={controlId}
          checked={checked}
          indeterminate={indeterminate}
          onCheckedChange={(next) => {
            onChange(next);
          }}
          disabled={controlDisabled}
          required={controlRequired}
          nativeButton
          render={<Pressable {...aria} appearance="control" data-ui="checkbox" className={styles['box']} />}
        >
          <BaseCheckbox.Indicator className={styles['indicator']}>
            <Icon name={indeterminate ? 'indeterminate' : 'check'} size="sm" />
          </BaseCheckbox.Indicator>
        </BaseCheckbox.Root>
      )}
    </FieldBase>
  );
}
