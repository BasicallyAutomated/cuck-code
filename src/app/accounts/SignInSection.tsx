/**
 * Settings › Sign-in methods (accounts phase 4a; the section that was "Your password", offered to anyone signed in as a
 * person): how they sign in, from `GET /v1/directory/me/sign-in-methods` (StateView: loading, the error with Retry,
 * then the two methods).
 *  - Password: set or not. The form under it changes it with the current one, or, for a person made at the welcome
 *    inside AutoHUB who has none, sets the first one with no current field (./PasswordSection.tsx); the section then
 *    shows it as set at once.
 *  - AutoHUB: each AutoHUB the account is linked on, by name, with when it was linked (and "Account made here" for an
 *    account made at its welcome), and Unlink, confirmed. Never the last way in: with no password and one link, Unlink
 *    is disabled and the reason said (the engine refuses it too, 409). An unlink asks the welcome inside AutoHUB again
 *    (src/app/shell/onboarding): on the hub page the next request is a hub viewer's, so the welcome then stands
 *    instead of the app.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback, useId } from 'react';
import type { AutohubSignIn, SignInMethods } from '../../api/contract/index.ts';
import { useCopy } from '../../copy/index.ts';
import {
  Button,
  Callout,
  Divider,
  Heading,
  IconTile,
  Inline,
  ListRow,
  RowList,
  Stack,
  StateView,
  StatusIndicator,
  Text,
  useConfirm,
  useToast,
  type MetaItem,
} from '@cuckcode/ui';
import { errorSentence } from '../mutation-toast.ts';
import { useServices } from '../services.ts';
import { toAsyncState } from '../shell/index.ts';
import { recheckHubWelcome } from '../shell/onboarding/hub-welcome-query.ts';
import { PasswordSection } from './PasswordSection.tsx';
import { isLastWayIn, keepSignInMethods, useSignInMethods } from './queries.ts';

export function SignInSection() {
  const t = useCopy();
  const methods = useSignInMethods();
  const { refetch } = methods;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  return (
    <Stack gap="4">
      <Text size="sm" tone="muted">
        {t('accounts.signIn.intro')}
      </Text>
      <StateView
        state={toAsyncState({ status: methods.status, data: methods.data, error: methods.error }, retry)}
        label={t('accounts.signIn.regionLabel')}
        errorTitle={t('accounts.signIn.errorTitle')}
      >
        {(data) => (
          <Stack gap="6">
            <PasswordMethod hasPassword={data.password} />
            <Divider />
            <AutohubMethods methods={data} />
          </Stack>
        )}
      </StateView>
    </Stack>
  );
}

function PasswordMethod({ hasPassword }: { readonly hasPassword: boolean }) {
  const t = useCopy();
  const queryClient = useQueryClient();
  return (
    <Stack gap="3">
      <Inline gap="2" align="center" wrap>
        <Heading level={4} size="sm">
          {t('accounts.signIn.password.title')}
        </Heading>
        <StatusIndicator tone={hasPassword ? 'success' : 'neutral'}>
          {t(hasPassword ? 'accounts.signIn.password.on' : 'accounts.signIn.password.off')}
        </StatusIndicator>
      </Inline>
      <PasswordSection
        hasPassword={hasPassword}
        onSet={() => {
          keepSignInMethods(queryClient, (methods) => ({ ...methods, password: true }));
        }}
      />
    </Stack>
  );
}

function AutohubMethods({ methods }: { readonly methods: SignInMethods }) {
  const t = useCopy();
  const { api } = useServices();
  const queryClient = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const ids = useId();
  const reasonId = `${ids}-reason`;
  const unlink = useMutation({
    mutationFn: (link: AutohubSignIn) => api.unlinkMyAutohub(link.linkId),
    onSuccess: (next, link) => {
      keepSignInMethods(queryClient, next);
      toast.show({ tone: 'success', title: t('accounts.signIn.autohub.done', { hubName: link.hubName }) });
      void recheckHubWelcome(queryClient);
    },
    onError: (error, link) => {
      toast.show({
        tone: 'danger',
        title: t('accounts.signIn.autohub.failed', { hubName: link.hubName }),
        description: errorSentence(error),
      });
    },
  });
  const lastWayIn = isLastWayIn(methods);

  const askToUnlink = (link: AutohubSignIn) => {
    void confirm({
      title: t('accounts.signIn.autohub.confirm.title', { hubName: link.hubName }),
      description: t('accounts.signIn.autohub.confirm.description', { hubName: link.hubName }),
      confirmLabel: t('accounts.signIn.autohub.confirm.confirm'),
      tone: 'danger',
    }).then((yes) => {
      if (yes) unlink.mutate(link);
    });
  };

  const metaOf = (link: AutohubSignIn): MetaItem[] => [
    { id: 'linked', label: t('accounts.signIn.autohub.linked'), time: link.linkedAt },
    ...(link.origin === 'created' ? [{ id: 'created', label: t('accounts.signIn.autohub.created') }] : []),
  ];

  return (
    <Stack gap="3">
      <Heading level={4} size="sm">
        {t('accounts.signIn.autohub.title')}
      </Heading>
      <Text size="sm" tone="muted">
        {t(methods.autohub.length === 0 ? 'accounts.signIn.autohub.none' : 'accounts.signIn.autohub.intro')}
      </Text>
      {methods.autohub.length === 0 ? null : (
        <RowList label={t('accounts.signIn.autohub.listLabel')}>
          {methods.autohub.map((link) => {
            const titleId = `${ids}-${link.linkId}`;
            return (
              <ListRow
                key={link.linkId}
                title={link.hubName}
                titleId={titleId}
                leading={<IconTile icon="link" tone="success" />}
                meta={metaOf(link)}
                trailing={
                  <Button
                    variant="secondary"
                    size="sm"
                    icon="unlink"
                    disabled={lastWayIn}
                    loading={unlink.isPending && unlink.variables.linkId === link.linkId}
                    aria-describedby={lastWayIn ? `${titleId} ${reasonId}` : titleId}
                    onClick={() => {
                      askToUnlink(link);
                    }}
                  >
                    {t('accounts.signIn.autohub.unlink')}
                  </Button>
                }
              />
            );
          })}
        </RowList>
      )}
      {lastWayIn && methods.autohub.length > 0 ? (
        <Callout tone="warning" icon="info">
          <Text id={reasonId} size="sm">
            {t('accounts.signIn.autohub.lastWayIn')}
          </Text>
        </Callout>
      ) : null}
    </Stack>
  );
}

export const Component = SignInSection;
