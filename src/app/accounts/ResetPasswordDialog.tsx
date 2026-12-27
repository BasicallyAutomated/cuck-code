/**
 * Settings › People › Set a new password (accounts phase 2f): an admin sets someone's password, typed twice; the
 * engine ends that person's sign-ins on every other device. A refusal shows above the fields in the catalog's sentence
 * for its code; a success closes and says so in a toast.
 */
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import type { DirectoryPerson } from '../../api/contract/index.ts';
import { useCopy } from '../../copy/index.ts';
import { Callout, FormDialog, PasswordField, Stack, useToast, type FormFieldError } from '@cuckcode/ui';
import { errorSentence } from '../mutation-toast.ts';
import { useServices } from '../services.ts';
import { fieldError, newPasswordErrors } from './form-checks.ts';

const FIELDS = { password: 'reset-password-new', confirm: 'reset-password-confirm' } as const;

export function ResetPasswordDialog({
  person,
  onClose,
}: {
  readonly person: DirectoryPerson;
  readonly onClose: () => void;
}) {
  const t = useCopy();
  const { api } = useServices();
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const name = person.displayName;
  const reset = useMutation({
    mutationFn: () => api.resetPersonPassword(person.id, { password }),
    onSuccess: () => {
      toast.show({ tone: 'success', title: t('accounts.people.done.passwordSet', { name }) });
      onClose();
    },
  });

  const submit = () => {
    const found = newPasswordErrors(FIELDS, password, confirm);
    setErrors(found);
    if (found.length === 0) reset.mutate();
  };

  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('accounts.people.resetDialog.title', { name })}
      description={t('accounts.people.resetDialog.description', { name })}
      submitLabel={t('accounts.people.resetDialog.submit')}
      onSubmit={submit}
      errors={errors}
      pending={reset.isPending}
      size="sm"
    >
      <Stack gap="4">
        {reset.isError ? (
          <Callout tone="danger" icon="error" title={t('accounts.people.failed.password')}>
            {errorSentence(reset.error)}
          </Callout>
        ) : null}
        <PasswordField
          id={FIELDS.password}
          autoComplete="new-password"
          label={t('accounts.people.resetDialog.password')}
          description={t('accounts.people.addDialog.passwordDescription')}
          value={password}
          onChange={setPassword}
          required
          {...fieldError(errors, FIELDS.password)}
        />
        <PasswordField
          id={FIELDS.confirm}
          autoComplete="new-password"
          label={t('accounts.people.resetDialog.confirm')}
          value={confirm}
          onChange={setConfirm}
          required
          {...fieldError(errors, FIELDS.confirm)}
        />
      </Stack>
    </FormDialog>
  );
}
