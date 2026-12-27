/**
 * ColorField — a native colour input (FieldBase's `<input type="color">`: the platform picker, keyboard operable,
 * announced as a colour well with its value) shown as a swatch, with the hex value beside it.
 */
import type { ColorFieldProps } from '../types.ts';
import { FieldBase, FieldInput } from '../primitives/FieldBase.tsx';
import styles from './ColorField.module.css';

const HEX6 = /^#[0-9a-f]{6}$/i;
const HEX3 = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i;

/**
 * The value the native input accepts: lowercase `#rrggbb` (a `#rgb` is expanded). Anything else is passed through,
 * and the control sanitizes it to black itself.
 */
function toColorInputValue(value: string): string {
  if (HEX6.test(value)) return value.toLowerCase();
  const short = HEX3.exec(value);
  return short
    ? `#${short
        .slice(1, 4)
        .map((digit) => digit.repeat(2))
        .join('')}`.toLowerCase()
    : value;
}

export function ColorField({
  label,
  hideLabel,
  description,
  error,
  disabled,
  required,
  id,
  value,
  onChange,
}: ColorFieldProps) {
  const hex = toColorInputValue(value);
  return (
    <FieldBase
      data-ui="color-field"
      label={label}
      hideLabel={hideLabel}
      description={description}
      error={error}
      disabled={disabled}
      required={required}
      id={id}
    >
      {(control) => (
        <span className={styles['row']}>
          <FieldInput
            {...control}
            type="color"
            value={hex}
            className={styles['swatch']}
            onChange={(event) => {
              onChange(event.target.value.toLowerCase());
            }}
          />
          <span className={styles['value']}>{hex}</span>
        </span>
      )}
    </FieldBase>
  );
}
