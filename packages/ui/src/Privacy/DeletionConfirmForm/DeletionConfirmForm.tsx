/**
 * DeletionConfirmForm — the last step of an irreversible deletion (props and when to use it: ../../types.ts): a Form
 * with the inline re-authentication when given (a PasswordField, or the `reauth` slot), a TextField for the phrase,
 * and a danger submit Button. Submitting checks what it holds (the phrase compared exactly, ignoring surrounding
 * spaces) and lists what is missing in the form's ErrorSummary; only then does `onSubmit` run. The server's refusal
 * (`error`) shows on the password field, or, without one, as a danger Callout above the button.
 */
import { useId, useState } from 'react';
import { t } from '../../adapters/strings.ts';
import type { DeletionConfirmFormProps, FormFieldError } from '../../types.ts';
import { Button } from '../../Button/Button.tsx';
import { Callout } from '../../Callout/Callout.tsx';
import { Form } from '../../Form/Form.tsx';
import { PasswordField } from '../../PasswordField/PasswordField.tsx';
import { TextField } from '../../TextField/TextField.tsx';
import styles from './DeletionConfirmForm.module.css';

export function DeletionConfirmForm({
  label,
  phrase,
  typed,
  onTypedChange,
  password,
  onPasswordChange,
  reauth,
  submitLabel,
  onSubmit,
  submitting = false,
  error,
  disabled = false,
}: DeletionConfirmFormProps) {
  const passwordId = useId();
  const phraseId = useId();
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const errorOf = (fieldId: string) => errors.find((entry) => entry.fieldId === fieldId)?.message;

  const submit = (): void => {
    if (disabled || submitting) return;
    const next: FormFieldError[] = [];
    const inlinePassword = reauth === undefined && password !== undefined;
    if (inlinePassword && password === '') {
      next.push({ fieldId: passwordId, message: t('ui.deletionConfirmForm.passwordMissing') });
    }
    if (typed.trim() !== phrase) {
      next.push({ fieldId: phraseId, message: t('ui.deletionConfirmForm.phraseMismatch', { phrase }) });
    }
    setErrors(next);
    if (next.length === 0) onSubmit();
  };

  const hasPasswordField = reauth === undefined && password !== undefined;
  const passwordError = errorOf(passwordId) ?? error;
  const phraseError = errorOf(phraseId);
  return (
    <div data-ui="deletion-confirm-form">
      <Form onSubmit={submit} errors={errors} label={label} summaryHeadingLevel={3}>
        <div className={styles['fields']}>
          {reauth}
          {hasPasswordField && (
            <PasswordField
              id={passwordId}
              label={t('ui.deletionConfirmForm.password')}
              description={t('ui.deletionConfirmForm.passwordHint')}
              autoComplete="current-password"
              required
              value={password}
              {...(passwordError === undefined ? {} : { error: passwordError })}
              onChange={(value) => {
                onPasswordChange?.(value);
                setErrors((current) => current.filter((entry) => entry.fieldId !== passwordId));
              }}
            />
          )}
          <TextField
            id={phraseId}
            label={t('ui.deletionConfirmForm.phraseLabel', { phrase })}
            autoComplete="off"
            required
            value={typed}
            {...(phraseError === undefined ? {} : { error: phraseError })}
            onChange={(value) => {
              onTypedChange(value);
              setErrors((current) => current.filter((entry) => entry.fieldId !== phraseId));
            }}
          />
          {!hasPasswordField && error !== undefined && <Callout tone="danger">{error}</Callout>}
          <div className={styles['actions']}>
            <Button type="submit" variant="danger" loading={submitting} disabled={disabled}>
              {submitLabel}
            </Button>
          </div>
        </div>
      </Form>
    </div>
  );
}
