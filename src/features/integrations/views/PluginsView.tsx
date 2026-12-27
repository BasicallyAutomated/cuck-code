/**
 * Installed plugins (capability `plugins.runtime`): each a ItemCard — what it is, its version and publisher, an
 * On switch, what it can do and adds (ScopeList) — with Uninstall (asks first). Dev-mode plugins (dev builds,
 * `plugins.devMode`) are listed with Unload, under the loader. In a build that cannot run sandboxed code the list stays
 * manageable and a notice says plugins cannot run here.
 */
import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useCallback } from 'react';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import type { InstalledPlugin, InstalledPluginList } from '../../../api/contract/index.ts';
import { pluginGroups } from '../../../app/platform/vocabulary.ts';
import { installedPluginsQuery, PLUGINS_RUN, removeDevPlugin, usePluginStore } from '../../../app/plugins/index.ts';
import { useServices } from '../../../app/services.ts';
import { toAsyncState } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import {
  Callout,
  Grid,
  ItemCard,
  ScopeList,
  Stack,
  StateView,
  Switch,
  Text,
  useAnnounce,
  useConfirm,
} from '@cuckcode/ui';
import { useIntegrationMutation, writeIntegration, writePlugin } from '../use-integrations.ts';

/** The dev-mode loader: dev and e2e builds only, behind its switch (absent from production bundles). */
const DevPluginLoader =
  __DEV_SURFACES__ && CAPABILITIES.plugins.devMode
    ? lazy(() => import('./DevPluginLoader.tsx').then((module) => ({ default: module.DevPluginLoader })))
    : null;

export function PluginsView() {
  const t = useCopy();
  const { api } = useServices();
  const confirm = useConfirm();
  const announce = useAnnounce();
  const query = useQuery(installedPluginsQuery(api));
  const { devPlugins } = usePluginStore();
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const toggle = useIntegrationMutation({
    run: (client, input: { readonly id: string; readonly enabled: boolean }) =>
      client.updatePlugin(input.id, { enabled: input.enabled }),
    onSuccess: (plugin, _input, cache) => {
      writePlugin(cache, plugin);
    },
  });
  const uninstall = useIntegrationMutation({
    run: (client, plugin: InstalledPlugin) => client.uninstallIntegration(plugin.integrationId),
    failureTitle: 'integrations.common.uninstallFailed',
    onSuccess: (removed, _plugin, cache) => {
      writeIntegration(cache, removed);
      announce(t('integrations.uninstalled', { name: removed.name }));
    },
  });

  const card = (plugin: InstalledPlugin) => (
    <ItemCard
      key={plugin.id}
      as="li"
      icon="plugin"
      title={plugin.manifest.name}
      description={plugin.manifest.description}
      meta={[
        { id: 'publisher', label: plugin.manifest.publisher },
        { id: 'version', label: t('integrations.plugins.version', { version: plugin.manifest.version }), mono: true },
      ]}
      actions={[
        {
          id: 'uninstall',
          label: t('integrations.common.uninstall'),
          icon: 'trash',
          variant: 'danger',
          loading: uninstall.isPending && uninstall.variables.id === plugin.id,
          onSelect: () => {
            void confirm({
              title: t('integrations.uninstallConfirm.title', { name: plugin.manifest.name }),
              description: t('integrations.uninstallConfirm.description'),
              confirmLabel: t('integrations.uninstallConfirm.confirm'),
              tone: 'danger',
            }).then((yes) => {
              if (yes) uninstall.mutate(plugin);
            });
          },
        },
      ]}
      actionsLabel={t('integrations.common.actions', { name: plugin.manifest.name })}
    >
      <Stack gap="3">
        <Switch
          label={t('integrations.plugins.enabled')}
          description={t('integrations.plugins.enabledDescription')}
          checked={toggle.isPending && toggle.variables.id === plugin.id ? toggle.variables.enabled : plugin.enabled}
          onChange={(enabled) => {
            toggle.mutate({ id: plugin.id, enabled });
          }}
        />
        <ScopeList label={t('integrations.sheet.access')} groups={pluginGroups(plugin.manifest)} headingLevel={4} />
      </Stack>
    </ItemCard>
  );

  return (
    <Stack gap="4">
      <Text size="sm" tone="muted">
        {t('integrations.plugins.intro')}
      </Text>
      {PLUGINS_RUN ? null : (
        <Callout tone="warning" icon="warning">
          {t('integrations.plugins.unavailable')}
        </Callout>
      )}
      <StateView
        state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
        label={t('integrations.plugins.regionLabel')}
        isEmpty={(data: InstalledPluginList) => data.plugins.length === 0 && devPlugins.length === 0}
        empty={{
          icon: 'plugin',
          title: t('integrations.plugins.empty.title'),
          description: t('integrations.plugins.empty.description'),
        }}
        errorTitle={t('integrations.plugins.errorTitle')}
      >
        {(data) => (
          <Grid as="ul" minColumn="md" gap="4" aria-label={t('integrations.plugins.listLabel')}>
            {data.plugins.map(card)}
            {devPlugins.map(({ plugin }) => (
              <ItemCard
                key={`dev:${plugin.id}`}
                as="li"
                icon="plugin"
                title={plugin.manifest.name}
                description={plugin.manifest.description}
                status={{ tone: 'accent', label: t('integrations.plugins.dev.badge') }}
                meta={[
                  { id: 'publisher', label: plugin.manifest.publisher },
                  {
                    id: 'version',
                    label: t('integrations.plugins.version', { version: plugin.manifest.version }),
                    mono: true,
                  },
                ]}
                actions={[
                  {
                    id: 'unload',
                    label: t('integrations.plugins.dev.remove'),
                    icon: 'close',
                    onSelect: () => {
                      removeDevPlugin(plugin.id);
                    },
                  },
                ]}
                actionsLabel={t('integrations.common.actions', { name: plugin.manifest.name })}
              >
                <ScopeList
                  label={t('integrations.sheet.access')}
                  groups={pluginGroups(plugin.manifest)}
                  headingLevel={4}
                />
              </ItemCard>
            ))}
          </Grid>
        )}
      </StateView>
      {DevPluginLoader === null ? null : (
        <Suspense fallback={null}>
          <DevPluginLoader />
        </Suspense>
      )}
    </Stack>
  );
}
