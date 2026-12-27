/**
 * An integration's details in a Sheet (`?integration=<id>`): who makes it (ConsentHeader), what it is, what it can do
 * (or what the person allowed, once installed), its settings, and Install / Settings / Uninstall (asks first).
 */
import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useCallback, useState } from 'react';
import type { Integration } from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { formatDate, toAsyncState } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import {
  ActionBar,
  ConsentHeader,
  DescriptionList,
  Heading,
  ScopeList,
  Sheet,
  Stack,
  StateView,
  StatusLine,
  Text,
  useAnnounce,
  useConfirm,
  type ActionSpec,
} from '@cuckcode/ui';
import { accessGroups, integrationStatus, subjectOf } from '../describe.ts';
import { integrationQuery } from '../queries.ts';
import { useIntegrationMutation, writeIntegration } from '../use-integrations.ts';

const InstallDialog = lazy(() => import('./InstallDialog.tsx').then((module) => ({ default: module.InstallDialog })));
const ConfigureDialog = lazy(() =>
  import('./ConfigureDialog.tsx').then((module) => ({ default: module.ConfigureDialog })),
);

export interface IntegrationSheetProps {
  readonly integrationId: string;
  readonly onClose: () => void;
}

export function IntegrationSheet({ integrationId, onClose }: IntegrationSheetProps) {
  const t = useCopy();
  const { api } = useServices();
  const query = useQuery(integrationQuery(api, integrationId));
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={
        query.data === undefined
          ? t('integrations.sheet.regionLabel')
          : t('integrations.data', { value: query.data.name })
      }
      hideTitle
    >
      <StateView
        state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
        label={t('integrations.sheet.regionLabel')}
        errorTitle={t('integrations.sheet.errorTitle')}
      >
        {(integration) => <IntegrationPanel integration={integration} />}
      </StateView>
    </Sheet>
  );
}

function IntegrationPanel({ integration }: { readonly integration: Integration }) {
  const t = useCopy();
  const confirm = useConfirm();
  const announce = useAnnounce();
  const [installing, setInstalling] = useState(false);
  const [configuring, setConfiguring] = useState(false);
  const uninstall = useIntegrationMutation({
    run: (client, _: null) => client.uninstallIntegration(integration.id),
    failureTitle: 'integrations.common.uninstallFailed',
    onSuccess: (removed, _vars, cache) => {
      writeIntegration(cache, removed);
      announce(t('integrations.uninstalled', { name: removed.name }));
    },
  });
  const { installation } = integration;
  const status = integrationStatus(integration);
  const actions: ActionSpec[] =
    installation === null
      ? [
          {
            id: 'install',
            label: t('integrations.common.install'),
            icon: 'plus',
            variant: 'primary',
            onSelect: () => {
              setInstalling(true);
            },
          },
        ]
      : [
          ...(integration.configFields.length === 0
            ? []
            : [
                {
                  id: 'configure',
                  label: t('integrations.common.configure'),
                  icon: 'settings',
                  onSelect: () => {
                    setConfiguring(true);
                  },
                } satisfies ActionSpec,
              ]),
          {
            id: 'uninstall',
            label: t('integrations.common.uninstall'),
            icon: 'trash',
            variant: 'danger',
            loading: uninstall.isPending,
            onSelect: () => {
              void confirm({
                title: t('integrations.uninstallConfirm.title', { name: integration.name }),
                description: t('integrations.uninstallConfirm.description'),
                confirmLabel: t('integrations.uninstallConfirm.confirm'),
                tone: 'danger',
              }).then((yes) => {
                if (yes) uninstall.mutate(null);
              });
            },
          },
        ];

  return (
    <Stack gap="5">
      <ConsentHeader subject={subjectOf(integration)} />
      {status === undefined ? null : <StatusLine status={status} />}
      <Text>{integration.description}</Text>
      <ActionBar label={t('integrations.common.actions', { name: integration.name })} actions={actions} />
      <Stack gap="3">
        <Heading level={3} size="md">
          {installation === null ? t('integrations.sheet.access') : t('integrations.sheet.accessGranted')}
        </Heading>
        <ScopeList
          label={t('integrations.sheet.access')}
          groups={accessGroups(integration)}
          headingLevel={4}
          empty={t('ui.consentPanel.nothing')}
        />
      </Stack>
      {installation === null ? null : (
        <DescriptionList
          items={[
            {
              id: 'installed',
              term: t('integrations.sheet.installedOn'),
              details: formatDate(installation.installedAt),
            },
          ]}
        />
      )}
      {installing ? (
        <Suspense fallback={null}>
          <InstallDialog
            integration={integration}
            onClose={() => {
              setInstalling(false);
            }}
          />
        </Suspense>
      ) : null}
      {configuring ? (
        <Suspense fallback={null}>
          <ConfigureDialog
            integration={integration}
            onClose={() => {
              setConfiguring(false);
            }}
          />
        </Suspense>
      ) : null}
    </Stack>
  );
}
