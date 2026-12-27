/**
 * Your password (accounts phase 2f; inside Settings › Sign-in methods, ./SignInSection.tsx): the current password, then
 * the new one typed twice (8 to 200 characters), checked before sending and again by the engine, which signs the
 * person out on their other devices. A wrong current password (403) is said by its field; any other refusal above the
 * form, in the catalog's sentence for its code. A success empties the form and says so in a toast.
 *
 * A person with no password yet (made at the welcome inside AutoHUB, accounts phase 4a: `hasPassword` false) sets
 * their first one: no current field, and nothing but the new password is sent, which the engine takes only from a
 * person who has none. `onSet` then tells the section, which shows the password as set.
 */
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useCopy } from '../../copy/index.ts';
import { Button, Callout, Form, Inline, PasswordField, Stack, Text, useToast, type FormFieldError } from '@cuckcode/ui';
import { errorSentence } from '../mutation-toast.ts';
import { useServices } from '../services.ts';
import { toApiErrorBody } from '../shell/index.ts';
import { fieldError, newPasswordErrors } from './form-checks.ts';

const FIELDS = { current: 'own-password-current', password: 'own-password-new', confirm: 'own-password-confirm' };

export interface PasswordSectionProps {
  /** The person has a password (default): change it with the current one. False: set their first one. */
  readonly hasPassword?: boolean;
  /** A password was set or changed. */
  readonly onSet?: () => void;
}

export function PasswordSection({ hasPassword = true, onSet }: PasswordSectionProps) {
  const t = useCopy();
  const { api } = useServices();
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const change = useMutation({
    mutationFn: () => api.changeOwnPassword(hasPassword ? { current, password } : { password }),
    onSuccess: () => {
      setCurrent('');
      setPassword('');
      setConfirm('');
      toast.show({ tone: 'success', title: t(hasPassword ? 'accounts.password.changed' : 'accounts.password.set') });
      onSet?.();
    },
    onError: (error) => {
      // The one refusal a field can say: the current password is not right.
      if (hasPassword && toApiErrorBody(error).code === 'forbidden') {
        setErrors([{ fieldId: FIELDS.current, message: t('accounts.password.wrongCurrent') }]);
      }
    },
  });
  const wrongCurrent = hasPassword && change.isError && toApiErrorBody(change.error).code === 'forbidden';

  const submit = () => {
    const found = [
      ...(hasPassword && current === ''
        ? [{ fieldId: FIELDS.current, message: t('accounts.errors.currentMissing') }]
        : []),
      ...newPasswordErrors(FIELDS, password, confirm),
    ];
    setErrors(found);
    if (found.length === 0) change.mutate();
  };

  return (
    <Stack gap="4">
      <Text size="sm" tone="muted">
        {t(hasPassword ? 'accounts.password.intro' : 'accounts.password.setIntro')}
      </Text>
      <Form
        label={t(hasPassword ? 'accounts.password.formLabel' : 'accounts.password.setFormLabel')}
        onSubmit={submit}
        errors={errors}
        summaryHeadingLevel={3}
      >
        <Stack gap="4">
          {change.isError && !wrongCurrent ? (
            <Callout
              tone="danger"
              icon="error"
              title={t(hasPassword ? 'accounts.password.failed' : 'accounts.password.setFailed')}
            >
              {errorSentence(change.error)}
            </Callout>
          ) : null}
          {hasPassword ? (
            <PasswordField
              id={FIELDS.current}
              autoComplete="current-password"
              label={t('accounts.password.current')}
              value={current}
              onChange={setCurrent}
              required
              {...fieldError(errors, FIELDS.current)}
            />
          ) : null}
          <PasswordField
            id={FIELDS.password}
            autoComplete="new-password"
            label={t('accounts.password.password')}
            description={t('accounts.password.passwordDescription')}
            value={password}
            onChange={setPassword}
            required
            {...fieldError(errors, FIELDS.password)}
          />
          <PasswordField
            id={FIELDS.confirm}
            autoComplete="new-password"
            label={t('accounts.password.confirm')}
            value={confirm}
            onChange={setConfirm}
            required
            {...fieldError(errors, FIELDS.confirm)}
          />
          <Inline justify="end">
            <Button type="submit" variant="primary" loading={change.isPending}>
              {t(hasPassword ? 'accounts.password.submit' : 'accounts.password.setSubmit')}
            </Button>
          </Inline>
        </Stack>
      </Form>
    </Stack>
  );
}
