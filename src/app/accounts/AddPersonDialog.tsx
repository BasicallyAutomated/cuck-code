/**
 * Settings › People › Add person (accounts phase 2f): a name, an email, a first password typed twice and an Admin
 * switch, checked before sending (./form-checks.ts) and again by the engine. An email someone already signs in with
 * (409) is said by the email field; any other refusal above the fields, in the catalog's sentence for its code. A
 * success puts the person in the list (./queries.ts › keepPerson), closes and says so in a toast.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { DirectoryPerson } from '../../api/contract/index.ts';
import { useCopy } from '../../copy/index.ts';
import {
  Callout,
  FormDialog,
  PasswordField,
  Stack,
  Switch,
  TextField,
  useToast,
  type FormFieldError,
} from '@cuckcode/ui';
import { errorSentence } from '../mutation-toast.ts';
import { useServices } from '../services.ts';
import { toApiErrorBody } from '../shell/index.ts';
import { emailErrors, fieldError, nameErrors, newPasswordErrors } from './form-checks.ts';
import { keepPerson } from './queries.ts';

const FIELDS = {
  name: 'add-person-name',
  email: 'add-person-email',
  password: 'add-person-password',
  confirm: 'add-person-confirm',
  admin: 'add-person-admin',
} as const;

export function AddPersonDialog({ onClose }: { readonly onClose: () => void }) {
  const t = useCopy();
  const { api } = useServices();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [admin, setAdmin] = useState(false);
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const create = useMutation({
    mutationFn: () =>
      api.createPerson({ displayName: name.trim(), email: email.trim(), password, ...(admin ? { admin: true } : {}) }),
    onSuccess: (person: DirectoryPerson) => {
      keepPerson(queryClient, person);
      toast.show({ tone: 'success', title: t('accounts.people.done.added', { name: person.displayName }) });
      onClose();
    },
    onError: (error) => {
      // The one refusal a field can say: the email is taken.
      if (toApiErrorBody(error).code === 'conflict') {
        setErrors([{ fieldId: FIELDS.email, message: t('accounts.people.addDialog.taken') }]);
      }
    },
  });
  const taken = create.isError && toApiErrorBody(create.error).code === 'conflict';

  const submit = () => {
    const found = [
      ...nameErrors(FIELDS.name, name),
      ...emailErrors(FIELDS.email, email),
      ...newPasswordErrors(FIELDS, password, confirm),
    ];
    setErrors(found);
    if (found.length === 0) create.mutate();
  };

  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('accounts.people.addDialog.title')}
      description={t('accounts.people.addDialog.description')}
      submitLabel={t('accounts.people.addDialog.submit')}
      onSubmit={submit}
      errors={errors}
      pending={create.isPending}
    >
      <Stack gap="4">
        {create.isError && !taken ? (
          <Callout tone="danger" icon="error" title={t('accounts.people.failed.add')}>
            {errorSentence(create.error)}
          </Callout>
        ) : null}
        <TextField
          id={FIELDS.name}
          autoComplete="off"
          label={t('accounts.people.addDialog.name')}
          value={name}
          onChange={setName}
          required
          {...fieldError(errors, FIELDS.name)}
        />
        <TextField
          id={FIELDS.email}
          type="email"
          autoComplete="off"
          label={t('accounts.people.addDialog.email')}
          description={t('accounts.people.addDialog.emailDescription')}
          value={email}
          onChange={setEmail}
          required
          {...fieldError(errors, FIELDS.email)}
        />
        <PasswordField
          id={FIELDS.password}
          autoComplete="new-password"
          label={t('accounts.people.addDialog.password')}
          description={t('accounts.people.addDialog.passwordDescription')}
          value={password}
          onChange={setPassword}
          required
          {...fieldError(errors, FIELDS.password)}
        />
        <PasswordField
          id={FIELDS.confirm}
          autoComplete="new-password"
          label={t('accounts.people.addDialog.confirm')}
          value={confirm}
          onChange={setConfirm}
          required
          {...fieldError(errors, FIELDS.confirm)}
        />
        <Switch
          id={FIELDS.admin}
          label={t('accounts.people.addDialog.admin')}
          description={t('accounts.people.addDialog.adminDescription')}
          checked={admin}
          onChange={setAdmin}
        />
      </Stack>
    </FormDialog>
  );
}
