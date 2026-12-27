/**
 * PasswordField — FieldBase's input as `type="password"` with a toggle IconButton inside its inline end. The toggle
 * is a pressed/unpressed button with one constant name ("Show password"), so a screen reader hears its state
 * change; the glyph swaps between an open and a struck-through eye. Showing the text keeps focus and the caret.
 */
import { useState } from 'react';
import { t } from '../adapters/strings.ts';
import type { PasswordFieldProps } from '../types.ts';
import { IconButton } from '../IconButton/IconButton.tsx';
import { FieldBase, FieldInput } from '../primitives/FieldBase.tsx';
import styles from './PasswordField.module.css';

export function PasswordField({
  label,
  hideLabel,
  description,
  error,
  disabled,
  required,
  id,
  value,
  onChange,
  autoComplete = 'current-password',
  placeholder,
}: PasswordFieldProps) {
  const [visible, setVisible] = useState(false);
  return (
    <FieldBase
      data-ui="password-field"
      label={label}
      hideLabel={hideLabel}
      description={description}
      error={error}
      disabled={disabled}
      required={required}
      id={id}
    >
      {(control) => (
        <>
          <FieldInput
            {...control}
            type={visible ? 'text' : 'password'}
            autoComplete={autoComplete}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={value}
            placeholder={placeholder}
            className={styles['input']}
            onChange={(event) => {
              onChange(event.target.value);
            }}
          />
          <span className={styles['toggle']}>
            <IconButton
              icon={visible ? 'conceal' : 'reveal'}
              label={t('ui.passwordField.show')}
              size="sm"
              pressed={visible}
              disabled={disabled === true}
              aria-controls={control.id}
              onClick={() => {
                setVisible((shown) => !shown);
              }}
            />
          </span>
        </>
      )}
    </FieldBase>
  );
}
