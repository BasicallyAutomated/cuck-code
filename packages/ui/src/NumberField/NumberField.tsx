/**
 * NumberField — Base UI's number field (a spinbutton: ArrowUp/Down step, Shift for large steps, Page Up/Down,
 * Home/End to min/max; typing is parsed and rewritten in the catalog's locale) between − and + buttons rendered
 * through Pressable. The buttons are pointer and touch helpers outside the tab order, as the spinbutton pattern
 * has them: the keyboard steps the input itself.
 */
import { NumberField as BaseNumberField } from '@base-ui/react/number-field';
import { t } from '../adapters/strings.ts';
import { LOCALE } from '../strings/locale.ts';
import type { NumberFieldProps } from '../types.ts';
import { Icon } from '../Icon/Icon.tsx';
import { numberFormatOptions } from '../lib/number-format.ts';
import { cx } from '../lib/cx.ts';
import fieldStyles from '../primitives/field-base.module.css';
import { FieldBase } from '../primitives/FieldBase.tsx';
import pressable from '../primitives/pressable.module.css';
import { Pressable } from '../primitives/Pressable.tsx';
import styles from './NumberField.module.css';

const LARGE_STEP_FACTOR = 10;

export function NumberField({
  label,
  hideLabel,
  description,
  error,
  disabled,
  required,
  id,
  value,
  onChange,
  min,
  max,
  step = 1,
  largeStep,
  format,
  placeholder,
}: NumberFieldProps) {
  const options = numberFormatOptions(format);
  return (
    <FieldBase
      data-ui="number-field"
      label={label}
      hideLabel={hideLabel}
      description={description}
      error={error}
      disabled={disabled}
      required={required}
      id={id}
    >
      {({ id: inputId, disabled: fieldDisabled, required: fieldRequired, ...aria }) => (
        <BaseNumberField.Root
          id={inputId}
          value={value}
          onValueChange={(next) => {
            onChange(next);
          }}
          {...(min === undefined ? {} : { min })}
          {...(max === undefined ? {} : { max })}
          step={step}
          largeStep={largeStep ?? step * LARGE_STEP_FACTOR}
          locale={LOCALE}
          {...(options === undefined ? {} : { format: options })}
          disabled={fieldDisabled}
          required={fieldRequired}
          className={styles['root']}
        >
          <BaseNumberField.Group className={styles['group']}>
            <BaseNumberField.Decrement
              aria-label={t('ui.numberField.decrement')}
              render={<Pressable appearance="secondary" data-ui="number-field-step" className={styles['step']} />}
            >
              <Icon name="minus" size="sm" />
            </BaseNumberField.Decrement>
            <BaseNumberField.Input
              {...aria}
              // Base UI hard-codes an English role description; the catalog's replaces it.
              aria-roledescription={t('ui.numberField.roleDescription')}
              placeholder={placeholder}
              className={cx(fieldStyles['control'], pressable['focus-ring'], styles['input'])}
            />
            <BaseNumberField.Increment
              aria-label={t('ui.numberField.increment')}
              render={<Pressable appearance="secondary" data-ui="number-field-step" className={styles['step']} />}
            >
              <Icon name="plus" size="sm" />
            </BaseNumberField.Increment>
          </BaseNumberField.Group>
        </BaseNumberField.Root>
      )}
    </FieldBase>
  );
}
