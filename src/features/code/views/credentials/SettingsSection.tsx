/**
 * Settings › Connections › Credentials (2026-11-24; docs/architecture/credentials.md): the person's API keys,
 * logins, SSH keys, secrets and environment sets, which agents use BY NAME and never see. Each card shows the
 * credential's kind, rules, a mask and a fingerprint (never a value), with Rules, Replace value, Usage and Delete. The
 * linked AutoHUB's shared credentials are listed under it, each linkable here (its value stays in AutoHUB). The server
 * enforces every rule.
 */
import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useCallback, useState } from 'react';
import type { Credential, CredentialList, HubCredentialOffer } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toAsyncState } from '../../../../app/shell/index.ts';
import { t } from '../../../../copy/index.ts';
import {
  Button,
  Callout,
  Card,
  Heading,
  Inline,
  ListRow,
  RowList,
  Stack,
  StateView,
  Text,
  useConfirm,
  type MetaItem,
} from '@cuckcode/ui';
import { credentialsQuery, useDeleteCredential, useLinkHubCredential } from './queries.ts';

/** The placeholder syntax, shown verbatim (machine text, not copy). */
const SYNTAX = { envVar: '$NAME', placeholder: '{{cred:NAME}}' } as const;

const Dialogs = () => import('./dialogs.tsx');
const AddCredentialDialog = lazy(() => Dialogs().then((module) => ({ default: module.AddCredentialDialog })));
const RulesDialog = lazy(() => Dialogs().then((module) => ({ default: module.RulesDialog })));
const ReplaceDialog = lazy(() => Dialogs().then((module) => ({ default: module.ReplaceDialog })));
const UsageDialog = lazy(() => Dialogs().then((module) => ({ default: module.UsageDialog })));

export function Component() {
  const { api } = useServices();
  const query = useQuery(credentialsQuery(api));
  const [adding, setAdding] = useState(false);
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  return (
    <Stack gap="6">
      <Text size="sm" tone="muted">
        {t('credentials.settings.intro', SYNTAX)}
      </Text>
      <Callout tone="neutral">{t('credentials.settings.engineNote')}</Callout>
      <Inline justify="end">
        <Button
          icon="plus"
          onClick={() => {
            setAdding(true);
          }}
        >
          {t('credentials.settings.add')}
        </Button>
      </Inline>
      <StateView
        state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
        label={t('credentials.settings.regionLabel')}
        isEmpty={(data) => data.items.length === 0 && data.hub.items.length === 0}
        empty={{
          icon: 'security',
          title: t('credentials.settings.empty.title'),
          description: t('credentials.settings.empty.description'),
        }}
        errorTitle={t('credentials.settings.errorTitle')}
      >
        {(data) => <Lists list={data} />}
      </StateView>
      <Suspense fallback={null}>
        {adding ? (
          <AddCredentialDialog
            onClose={() => {
              setAdding(false);
            }}
          />
        ) : null}
      </Suspense>
    </Stack>
  );
}

function Lists({ list }: { readonly list: CredentialList }) {
  return (
    <Stack gap="4">
      {list.items.map((credential) => (
        <CredentialCard key={credential.id} credential={credential} />
      ))}
      <HubOffers hub={list.hub} />
    </Stack>
  );
}

function metaOf(credential: Credential): MetaItem[] {
  const shown = credential.fields.find((field) => field.secret && field.shown !== null)?.shown ?? null;
  const { rules } = credential;
  return [
    { id: 'type', label: t(`credentials.type.${credential.type}`) },
    ...rules.tools.map((tool) => ({ id: `tool-${tool}`, label: t(`credentials.tool.${tool}`) })),
    {
      id: 'hosts',
      label:
        rules.hosts.length === 0
          ? t('credentials.meta.noHosts')
          : t('credentials.meta.hosts', { hosts: rules.hosts.join(', ') }),
    },
    {
      id: 'projects',
      label: rules.projectIds === null ? t('credentials.meta.everyProject') : t('credentials.meta.someProjects'),
    },
    { id: 'asks', label: rules.trusted ? t('credentials.meta.trusted') : t('credentials.meta.asks') },
    ...(credential.source === 'hub' ? [{ id: 'hub', label: t('credentials.meta.hub') }] : []),
    ...(shown === null ? [] : [{ id: 'mask', label: t('credentials.meta.endsWith', { mask: shown }), mono: true }]),
    ...(credential.fingerprint === null
      ? []
      : [
          {
            id: 'fingerprint',
            label: t('credentials.meta.fingerprint', { fingerprint: credential.fingerprint }),
            mono: true,
          },
        ]),
    credential.lastUsedAt === null
      ? { id: 'used', label: t('credentials.meta.neverUsed') }
      : { id: 'used', label: t('credentials.meta.lastUsed'), time: credential.lastUsedAt },
  ];
}

type Open = 'rules' | 'replace' | 'usage' | null;

function CredentialCard({ credential }: { readonly credential: Credential }) {
  const confirm = useConfirm();
  const remove = useDeleteCredential();
  const [open, setOpen] = useState<Open>(null);
  const close = (): void => {
    setOpen(null);
  };
  return (
    <Card variant="outline" label={t('credentials.dataName', { name: credential.name })}>
      <Stack gap="3">
        <ListRow
          as="div"
          title={credential.name}
          titleMono
          {...(credential.description === '' ? {} : { description: credential.description })}
          meta={metaOf(credential)}
        />
        <Inline gap="2">
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setOpen('rules');
            }}
          >
            {t('credentials.settings.rules')}
          </Button>
          {credential.source === 'app' ? (
            <Button
              size="sm"
              variant="secondary"
              icon="security"
              onClick={() => {
                setOpen('replace');
              }}
            >
              {t('credentials.settings.replace')}
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setOpen('usage');
            }}
          >
            {t('credentials.settings.uses')}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            loading={remove.isPending}
            onClick={() => {
              void confirm({
                title: t('credentials.settings.deleteConfirm.title', { name: credential.name }),
                description: t('credentials.settings.deleteConfirm.description'),
                confirmLabel: t('credentials.settings.deleteConfirm.confirm'),
                tone: 'danger',
              }).then((yes) => {
                if (yes) remove.mutate(credential.id);
              });
            }}
          >
            {t('credentials.settings.delete')}
          </Button>
        </Inline>
        <Suspense fallback={null}>
          {open === 'rules' ? <RulesDialog credential={credential} onClose={close} /> : null}
          {open === 'replace' ? <ReplaceDialog credential={credential} onClose={close} /> : null}
          {open === 'usage' ? <UsageDialog credential={credential} onClose={close} /> : null}
        </Suspense>
      </Stack>
    </Card>
  );
}

function HubOffers({ hub }: { readonly hub: CredentialList['hub'] }) {
  const link = useLinkHubCredential();
  const note =
    hub.state === 'not-linked'
      ? t('credentials.hub.notLinked')
      : hub.state === 'not-offered'
        ? t('credentials.hub.notOffered')
        : hub.state === 'not-yours'
          ? t('credentials.hub.notYours')
          : hub.state === 'error'
            ? t('credentials.hub.error')
            : hub.items.length === 0
              ? t('credentials.hub.none')
              : null;
  const linkOne = (offer: HubCredentialOffer): void => {
    link.mutate({
      hubCredentialId: offer.hubCredentialId,
      rules: { projectIds: null, tools: [], hosts: [], trusted: false, fillAnywhere: false },
    });
  };
  return (
    <Stack gap="2">
      <Heading level={3} size="sm">
        {t('credentials.hub.title')}
      </Heading>
      <Text size="sm" tone="muted">
        {t('credentials.hub.intro')}
      </Text>
      {note === null ? (
        <RowList label={t('credentials.hub.title')}>
          {hub.items.map((offer) => (
            <ListRow
              key={offer.hubCredentialId}
              title={offer.name}
              titleMono
              {...(offer.description === '' ? {} : { description: offer.description })}
              meta={[
                { id: 'type', label: t(`credentials.type.${offer.type}`) },
                ...(offer.mask === null
                  ? []
                  : [{ id: 'mask', label: t('credentials.meta.endsWith', { mask: offer.mask }), mono: true }]),
              ]}
              trailing={
                offer.linkedAs === null ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={link.isPending}
                    onClick={() => {
                      linkOne(offer);
                    }}
                  >
                    {t('credentials.hub.link')}
                  </Button>
                ) : (
                  <Text size="sm" tone="muted">
                    {t('credentials.hub.linked')}
                  </Text>
                )
              }
            />
          ))}
        </RowList>
      ) : (
        <Text size="sm" tone="muted">
          {note}
        </Text>
      )}
    </Stack>
  );
}
