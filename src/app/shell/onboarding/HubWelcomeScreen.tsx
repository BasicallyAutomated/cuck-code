/**
 * The welcome inside AutoHUB (./HubWelcomeGate.tsx loads this, with its copy, only on a page that shows it): the brand
 * mark, "Welcome to {appName}, <name>", where they came from, then their two choices, each a card of its own:
 *  - Create my account: the name and email the new account takes from AutoHUB, and one button. Unavailable, with the
 *    reason, when the hub has no email for them or the address already has an account here (the engine refuses it:
 *    never an account merged by email), which points to linking instead.
 *  - I already have an account: its email and password (checked here first, then by the engine), "Link and continue".
 *    A wrong pair, the lockout after five tries and an account already linked are each said plainly on the card.
 * While the answer is on its way (the hosted page only) it says it is opening, and a failure has Retry (StateView).
 * Either choice in flight holds the other. A refusal that may mean the welcome changed (409: the address was taken
 * meanwhile, or this person is someone here already) asks the welcome again (`onRecheck`).
 *
 * The screen's column is the wide measure (BlockingScreen `size="lg"`: the greeting with a full name fits a line at
 * medium and expanded), its title focused quietly on arrival (no ring unless on the keyboard). Why a new account can't
 * be made is an info callout (the accent tint, clear on the raised card in dark too); a refusal is a danger callout
 * whose first line says what failed, in the body's size, then why.
 */
import { useMutation } from '@tanstack/react-query';
import { useId, useState } from 'react';
import type { Session } from '../../../api/contract/index.ts';
import { useCopy } from '../../../copy/index.ts';
import {
  BlockingScreen,
  Button,
  Callout,
  Card,
  DescriptionList,
  Form,
  Heading,
  Inline,
  PasswordField,
  Spinner,
  Stack,
  StateView,
  Text,
  TextField,
  useIntroHold,
  type AsyncState,
  type FormFieldError,
} from '@cuckcode/ui';
import { errorSentence } from '../../mutation-toast.ts';
import { useServices } from '../../services.ts';
import { toApiErrorBody } from '../async-state.ts';
import { newAccountName, type DueHubWelcome } from './hub-welcome-query.ts';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const FIELDS = { email: 'hub-welcome-email', password: 'hub-welcome-password' } as const;

export interface HubWelcomeProps {
  readonly state: AsyncState<DueHubWelcome>;
  /** A choice succeeded: the session of the person this page now is. */
  readonly onDone: (session: Session) => void;
  /** Ask the welcome again (a refusal that may mean it changed). */
  readonly onRecheck: () => void;
}

export function HubWelcome({ state, onDone, onRecheck }: HubWelcomeProps) {
  const t = useCopy();
  // The app's intro (when it plays) holds its splash over the check, not over the welcome.
  useIntroHold(state.status === 'loading');
  const welcome = state.status === 'success' ? state.data : null;
  const name = welcome?.name.trim() ?? '';
  let title = t('hubWelcome.titleUnnamed');
  if (state.status === 'loading') title = t('hubWelcome.checking');
  else if (name !== '') title = t('hubWelcome.title', { name });
  return (
    <BlockingScreen
      title={title}
      size="lg"
      {...(welcome === null ? {} : { description: t('hubWelcome.description', { hubName: welcome.hubName }) })}
    >
      <StateView
        state={state}
        label={t('hubWelcome.regionLabel')}
        errorTitle={t('hubWelcome.errorTitle')}
        loading={
          <Inline justify="center">
            <Spinner size="lg" label={t('hubWelcome.checkingLabel')} />
          </Inline>
        }
      >
        {(due) => <Choices welcome={due} onDone={onDone} onRecheck={onRecheck} />}
      </StateView>
    </BlockingScreen>
  );
}

function Choices({
  welcome,
  onDone,
  onRecheck,
}: {
  readonly welcome: DueHubWelcome;
  readonly onDone: (session: Session) => void;
  readonly onRecheck: () => void;
}) {
  const t = useCopy();
  const { api } = useServices();
  const ids = { create: useId(), link: useId(), reason: useId() };
  // The owner's case: his AutoHUB address is his account's here, so the link form starts with it (also when the
  // welcome, asked again after a refused new account, only now says so, unless something was typed already).
  const takenAddress = welcome.addressTaken ? welcome.email : null;
  const [email, setEmail] = useState(takenAddress ?? '');
  const [seenTaken, setSeenTaken] = useState(takenAddress);
  if (takenAddress !== seenTaken) {
    setSeenTaken(takenAddress);
    if (takenAddress !== null && email === '') setEmail(takenAddress);
  }
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const recheckOnConflict = (error: unknown) => {
    if (toApiErrorBody(error).code === 'conflict') onRecheck();
  };
  const create = useMutation({
    mutationFn: () => api.completeHubWelcome({ mode: 'create' }),
    onSuccess: onDone,
    onError: recheckOnConflict,
  });
  const link = useMutation({
    mutationFn: () => api.completeHubWelcome({ mode: 'link', email: email.trim(), password }),
    onSuccess: onDone,
    onError: recheckOnConflict,
  });

  const canCreate = welcome.email !== null && !welcome.addressTaken;
  let reason: string | null = null;
  // Accounts phase 5: an account another AutoHUB made with no password can't be linked yet: say where to set one.
  const takenFrom = welcome.takenFrom ?? null;
  if (welcome.email === null) reason = t('hubWelcome.create.noEmailReason');
  else if (welcome.addressTaken && takenFrom !== null) reason = t('hubWelcome.create.takenFrom', { hub: takenFrom });
  else if (welcome.addressTaken) reason = t('hubWelcome.create.taken', { email: welcome.email });
  // A conflict the welcome asked again now explains (the reason above) needs no second sentence.
  const createProblem =
    create.isError && !(toApiErrorBody(create.error).code === 'conflict' && !canCreate)
      ? errorSentence(create.error)
      : null;

  const linkProblem = (): string => {
    switch (toApiErrorBody(link.error).code) {
      case 'forbidden':
        return t('hubWelcome.link.wrong');
      case 'rate_limited':
        return t('hubWelcome.link.lockedOut');
      case 'conflict':
        return t('hubWelcome.link.alreadyLinked');
      default:
        return errorSentence(link.error);
    }
  };

  const submitLink = () => {
    const found: FormFieldError[] = [];
    if (!EMAIL.test(email.trim()))
      found.push({ fieldId: FIELDS.email, message: t('hubWelcome.link.errors.emailInvalid') });
    if (password === '') found.push({ fieldId: FIELDS.password, message: t('hubWelcome.link.errors.passwordMissing') });
    setErrors(found);
    if (found.length === 0) link.mutate();
  };
  const fieldError = (id: string) => {
    const error = errors.find((each) => each.fieldId === id)?.message;
    return error === undefined ? {} : { error };
  };

  return (
    <Stack gap="4">
      <Card as="section" variant="raised" padding="5" aria-labelledby={ids.create}>
        <Stack gap="4">
          <Stack gap="2">
            <Heading level={2} size="lg" id={ids.create}>
              {t('hubWelcome.create.title')}
            </Heading>
            <Text size="sm" tone="muted">
              {t('hubWelcome.create.description')}
            </Text>
          </Stack>
          <DescriptionList
            layout="properties"
            label={t('hubWelcome.create.detailsLabel')}
            items={[
              { id: 'name', term: t('hubWelcome.create.name'), details: newAccountName(welcome) },
              {
                id: 'email',
                term: t('hubWelcome.create.email'),
                details: welcome.email ?? t('hubWelcome.create.noEmail'),
              },
            ]}
          />
          {reason === null ? null : (
            <Callout tone="accent" icon="info">
              <Text id={ids.reason}>{reason}</Text>
            </Callout>
          )}
          {createProblem === null ? null : <Refusal what={t('hubWelcome.create.failed')} why={createProblem} />}
          <Button
            variant={canCreate ? 'primary' : 'secondary'}
            fullWidth
            disabled={!canCreate || link.isPending}
            loading={create.isPending}
            onClick={() => {
              create.mutate();
            }}
            {...(reason === null ? {} : { 'aria-describedby': ids.reason })}
          >
            {t('hubWelcome.create.action')}
          </Button>
        </Stack>
      </Card>
      <Text size="sm" tone="muted" align="center">
        {t('hubWelcome.or')}
      </Text>
      <Card as="section" variant="raised" padding="5" aria-labelledby={ids.link}>
        <Stack gap="4">
          <Stack gap="2">
            <Heading level={2} size="lg" id={ids.link}>
              {t('hubWelcome.link.title')}
            </Heading>
            <Text size="sm" tone="muted">
              {t('hubWelcome.link.description')}
            </Text>
          </Stack>
          <Form label={t('hubWelcome.link.formLabel')} onSubmit={submitLink} errors={errors} summaryHeadingLevel={3}>
            <Stack gap="4">
              {link.isError ? <Refusal what={t('hubWelcome.link.failed')} why={linkProblem()} /> : null}
              <TextField
                id={FIELDS.email}
                type="email"
                autoComplete="username"
                label={t('hubWelcome.link.email')}
                value={email}
                onChange={setEmail}
                required
                {...fieldError(FIELDS.email)}
              />
              <PasswordField
                id={FIELDS.password}
                autoComplete="current-password"
                label={t('hubWelcome.link.password')}
                value={password}
                onChange={setPassword}
                required
                {...fieldError(FIELDS.password)}
              />
              <Button
                type="submit"
                variant={canCreate ? 'secondary' : 'primary'}
                fullWidth
                disabled={create.isPending}
                loading={link.isPending}
              >
                {t('hubWelcome.link.action')}
              </Button>
            </Stack>
          </Form>
        </Stack>
      </Card>
    </Stack>
  );
}

/** A choice refused: the callout's body says what failed (its first line, in semibold), then why. */
function Refusal({ what, why }: { readonly what: string; readonly why: string }) {
  return (
    <Callout tone="danger" icon="error">
      <Stack gap="1">
        <Text size="sm" weight="semibold">
          {what}
        </Text>
        <Text size="sm">{why}</Text>
      </Stack>
    </Callout>
  );
}
