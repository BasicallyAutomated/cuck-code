/**
 * RadioGroup — Base UI's radio group (roving focus: arrow keys move and select, Tab enters at the checked radio)
 * with each radio rendered through Pressable (`<button role="radio">`, the `control` palette) and named by its
 * own `<label>`. FieldBase labels the group (`labelFor="group"`) and wires its description and error.
 */
import { Radio } from '@base-ui/react/radio';
import { RadioGroup as BaseRadioGroup } from '@base-ui/react/radio-group';
import type { RadioGroupProps } from '../types.ts';
import { cx } from '../lib/cx.ts';
import { FieldBase, FieldLabel } from '../primitives/FieldBase.tsx';
import { Pressable } from '../primitives/Pressable.tsx';
import styles from './RadioGroup.module.css';

export function RadioGroup<V extends string>({
  label,
  hideLabel,
  description,
  error,
  disabled,
  required,
  id,
  value,
  options,
  onChange,
  orientation = 'vertical',
}: RadioGroupProps<V>) {
  return (
    <FieldBase
      data-ui="radio-group"
      labelFor="group"
      label={label}
      hideLabel={hideLabel}
      description={description}
      error={error}
      disabled={disabled}
      required={required}
      id={id}
    >
      {({ id: groupId, disabled: groupDisabled, required: groupRequired, ...aria }) => (
        <BaseRadioGroup
          {...aria}
          id={groupId}
          value={value}
          onValueChange={(next) => {
            const option = options.find((candidate) => candidate.value === next);
            if (option !== undefined) onChange(option.value);
          }}
          disabled={groupDisabled}
          required={groupRequired}
          aria-orientation={orientation}
          className={cx(styles['group'], styles[orientation])}
        >
          {options.map((option, index) => {
            const radioId = `${groupId}-${String(index)}`;
            const descriptionId = option.description === undefined ? undefined : `${radioId}-description`;
            return (
              <div key={option.value} className={styles['option']}>
                <Radio.Root
                  id={radioId}
                  value={option.value}
                  disabled={option.disabled}
                  nativeButton
                  render={
                    <Pressable
                      appearance="control"
                      data-ui="radio"
                      aria-describedby={descriptionId}
                      className={styles['radio']}
                    />
                  }
                >
                  <Radio.Indicator className={styles['indicator']} />
                </Radio.Root>
                <FieldLabel htmlFor={radioId} className={styles['label']}>
                  {option.label}
                </FieldLabel>
                {option.description === undefined ? null : (
                  <p id={descriptionId} className={styles['description']}>
                    {option.description}
                  </p>
                )}
              </div>
            );
          })}
        </BaseRadioGroup>
      )}
    </FieldBase>
  );
}
