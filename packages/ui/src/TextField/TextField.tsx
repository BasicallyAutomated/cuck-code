/** TextField — a single-line input with label, description and error wired by FieldBase. */
import type { TextFieldProps } from '../types.ts';
import { FieldBase, FieldInput } from '../primitives/FieldBase.tsx';
import styles from './TextField.module.css';

export function TextField({
  label,
  hideLabel,
  description,
  error,
  disabled,
  required,
  id,
  value,
  onChange,
  type = 'text',
  placeholder,
  autoComplete,
  ref,
}: TextFieldProps) {
  return (
    <FieldBase
      data-ui="text-field"
      label={label}
      hideLabel={hideLabel}
      description={description}
      error={error}
      disabled={disabled}
      required={required}
      id={id}
    >
      {(control) => (
        <FieldInput
          {...control}
          ref={ref}
          type={type}
          value={value}
          placeholder={placeholder}
          {...(autoComplete === undefined ? {} : { autoComplete })}
          {...(type === 'email' ? { autoCapitalize: 'none', spellCheck: false } : {})}
          className={styles['input']}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
      )}
    </FieldBase>
  );
}
