/**
 * The first-run onboarding screens (./OnboardingGate.tsx loads this only when the engine says onboarding is due, so
 * a set-up machine's start-up never carries it): the form that makes the admin account (`POST /v1/auth/onboarding`),
 * the "already set up" answer when someone else finished first (409), and the "You're the admin" moment after a
 * success. The form checks what it can before sending (a name, an email, 8 to 200 characters typed twice); the engine
 * checks it all again. The session query is filled from the answer, so the account menu shows the new name at once.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { CompleteOnboardingResult } from '../../../api/contract/index.ts';
import { useCopy } from '../../../copy/index.ts';
import {
  BlockingScreen,
  Button,
  Callout,
  Card,
  Form,
  PasswordField,
  Stack,
  TextField,
  type FormFieldError,
} from '@cuckcode/ui';
import { errorSentence } from '../../mutation-toast.ts';
import { useServices } from '../../services.ts';
import { LOCAL_PERSON_QUERY_KEY } from '../account/local-person.ts';
import { toApiErrorBody } from '../async-state.ts';

/** The engine's own bounds (server/core/lan/password.ts, src/api/worker/http/auth.ts). */
const MIN_LENGTH = 8;
const MAX_LENGTH = 200;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const FIELDS = {
  displayName: 'onboarding-name',
  email: 'onboarding-email',
  password: 'onboarding-password',
  confirm: 'onboarding-confirm',
} as const;

/** The whole flow; `onOpen` lets the app in (after the success moment, or once told someone finished first). */
export function Onboarding({ onOpen }: { readonly onOpen: () => void }) {
  const queryClient = useQueryClient();
  const [done, setDone] = useState<CompleteOnboardingResult | null>(null);
  if (done !== null) return <Done session={done} onOpen={onOpen} />;
  return (
    <OnboardingScreen
      onDone={(session) => {
        queryClient.setQueryData(LOCAL_PERSON_QUERY_KEY, session.user);
        setDone(session);
      }}
      onTaken={onOpen}
    />
  );
}

function OnboardingScreen({
  onDone,
  onTaken,
}: {
  readonly onDone: (session: CompleteOnboardingResult) => void;
  readonly onTaken: () => void;
}) {
  const t = useCopy();
  const { api } = useServices();
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const create = useMutation({
    mutationFn: () => api.completeOnboarding({ displayName: displayName.trim(), email: email.trim(), password }),
    onSuccess: onDone,
  });
  const taken = create.isError && toApiErrorBody(create.error).code === 'conflict';

  const submit = () => {
    const found: FormFieldError[] = [];
    if (displayName.trim() === '') {
      found.push({ fieldId: FIELDS.displayName, message: t('onboarding.errors.displayNameMissing') });
    }
    if (!EMAIL.test(email.trim())) found.push({ fieldId: FIELDS.email, message: t('onboarding.errors.emailInvalid') });
    if (password.length < MIN_LENGTH || password.length > MAX_LENGTH) {
      found.push({ fieldId: FIELDS.password, message: t('onboarding.errors.passwordLength') });
    } else if (password !== confirm) {
      found.push({ fieldId: FIELDS.confirm, message: t('onboarding.errors.mismatch') });
    }
    setErrors(found);
    if (found.length === 0) create.mutate();
  };
  const field = (id: string) => {
    const error = errors.find((each) => each.fieldId === id)?.message;
    return error === undefined ? {} : { error };
  };

  if (taken) {
    return (
      <BlockingScreen
        title={t('onboarding.title')}
        description={t('onboarding.errors.taken')}
        action={{ label: t('onboarding.taken.action'), onClick: onTaken }}
      />
    );
  }
  return (
    <BlockingScreen
      title={t('onboarding.title')}
      description={t('onboarding.description')}
      detail={t('onboarding.detail')}
    >
      <Card variant="raised" padding="5">
        <Form label={t('onboarding.form.label')} onSubmit={submit} errors={errors}>
          <Stack gap="4">
            {create.isError ? <Callout tone="danger">{errorSentence(create.error)}</Callout> : null}
            <TextField
              id={FIELDS.displayName}
              autoComplete="name"
              label={t('onboarding.form.displayName')}
              description={t('onboarding.form.displayNameDescription')}
              value={displayName}
              onChange={setDisplayName}
              required
              {...field(FIELDS.displayName)}
            />
            <TextField
              id={FIELDS.email}
              type="email"
              autoComplete="username"
              label={t('onboarding.form.email')}
              description={t('onboarding.form.emailDescription')}
              value={email}
              onChange={setEmail}
              required
              {...field(FIELDS.email)}
            />
            <PasswordField
              id={FIELDS.password}
              autoComplete="new-password"
              label={t('onboarding.form.password')}
              description={t('onboarding.form.passwordDescription')}
              value={password}
              onChange={setPassword}
              required
              {...field(FIELDS.password)}
            />
            <PasswordField
              id={FIELDS.confirm}
              autoComplete="new-password"
              label={t('onboarding.form.confirm')}
              value={confirm}
              onChange={setConfirm}
              required
              {...field(FIELDS.confirm)}
            />
            <Button type="submit" variant="primary" loading={create.isPending}>
              {t('onboarding.form.submit')}
            </Button>
          </Stack>
        </Form>
      </Card>
    </BlockingScreen>
  );
}

/** The moment after: who is signed in, and the way into the app. */
function Done({ session, onOpen }: { readonly session: CompleteOnboardingResult; readonly onOpen: () => void }) {
  const t = useCopy();
  return (
    <BlockingScreen
      illustration="welcome"
      title={t('onboarding.done.title')}
      description={t('onboarding.done.description', { email: session.user.email })}
      action={{ label: t('onboarding.done.action'), onClick: onOpen }}
    />
  );
}
