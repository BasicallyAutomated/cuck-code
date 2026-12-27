/**
 * Switch — an on/off setting: Base UI's switch rendered through Pressable (`<button role="switch">`) with
 * FieldBase's label (label first, switch at the inline end, as settings rows read).
 */
import { Switch as BaseSwitch } from '@base-ui/react/switch';
import type { SwitchProps } from '../types.ts';
import { FieldBase } from '../primitives/FieldBase.tsx';
import { Pressable } from '../primitives/Pressable.tsx';
import styles from './Switch.module.css';

export function Switch({ label, description, error, disabled, required, id, checked, onChange }: SwitchProps) {
  return (
    <FieldBase
      data-ui="switch-field"
      placement="inline-end"
      label={label}
      description={description}
      error={error}
      disabled={disabled}
      required={required}
      id={id}
    >
      {({ id: controlId, disabled: controlDisabled, required: controlRequired, ...aria }) => (
        <BaseSwitch.Root
          id={controlId}
          checked={checked}
          onCheckedChange={(next) => {
            onChange(next);
          }}
          disabled={controlDisabled}
          required={controlRequired}
          nativeButton
          render={<Pressable {...aria} appearance="control" data-ui="switch" className={styles['track']} />}
        >
          <BaseSwitch.Thumb className={styles['thumb']} />
        </BaseSwitch.Root>
      )}
    </FieldBase>
  );
}
