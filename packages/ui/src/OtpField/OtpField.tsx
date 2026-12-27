/**
 * OtpField — Base UI's OTP field: one box per character with a single tab stop (arrow keys move between boxes),
 * typing advances, Backspace steps back, and a paste or an SMS autofill (`autocomplete="one-time-code"` on the
 * first box) spreads the code over every box. FieldBase names the group and the first box; the others are
 * "Character n of N".
 */
import { OTPField } from '@base-ui/react/otp-field';
import { t } from '../adapters/strings.ts';
import type { OtpFieldProps } from '../types.ts';
import { formatCount } from '../lib/count.ts';
import { cx } from '../lib/cx.ts';
import fieldStyles from '../primitives/field-base.module.css';
import { FieldBase } from '../primitives/FieldBase.tsx';
import pressable from '../primitives/pressable.module.css';
import styles from './OtpField.module.css';

const DEFAULT_LENGTH = 6;

export function OtpField({
  label,
  hideLabel,
  description,
  error,
  disabled,
  required,
  id,
  value,
  onChange,
  onComplete,
  length = DEFAULT_LENGTH,
  characters = 'numeric',
}: OtpFieldProps) {
  return (
    <FieldBase
      data-ui="otp-field"
      labelFor="group"
      label={label}
      hideLabel={hideLabel}
      description={description}
      error={error}
      disabled={disabled}
      required={required}
      id={id}
    >
      {({ id: firstId, disabled: fieldDisabled, required: fieldRequired, 'aria-invalid': invalid, ...aria }) => (
        <OTPField.Root
          {...aria}
          id={firstId}
          length={length}
          value={value}
          onValueChange={(next) => {
            onChange(next);
          }}
          {...(onComplete === undefined
            ? {}
            : {
                onValueComplete: (complete: string) => {
                  onComplete(complete);
                },
              })}
          validationType={characters}
          autoComplete="one-time-code"
          disabled={fieldDisabled}
          required={fieldRequired}
          className={styles['root']}
        >
          {Array.from({ length }, (_, index) => (
            <OTPField.Input
              // Slots are positional: slot n is always character n.
              key={`slot-${String(index)}`}
              // The first box takes the field's label (Base UI's labelling of an OTP field); the rest say
              // which character they hold.
              {...(index === 0
                ? { 'aria-labelledby': aria['aria-labelledby'] }
                : {
                    'aria-label': t('ui.otpField.slot', {
                      index: formatCount(index + 1),
                      count: formatCount(length),
                    }),
                  })}
              aria-invalid={invalid}
              className={cx(fieldStyles['control'], pressable['focus-ring'], styles['slot'])}
            />
          ))}
        </OTPField.Root>
      )}
    </FieldBase>
  );
}
