/**
 * The integrations mock fragment: the directory, installations and installed plugins kept in memory (seeded from
 * src/mocks/integrations.mock.ts; it holds no data itself), with the checks a server makes: a grant must be exactly
 * the scopes the integration asks for, required settings must be filled, a plugin's storage needs its `storage`
 * permission and stays within PLUGIN_STORAGE_QUOTAS. Installing a plugin integration installs the plugin;
 * uninstalling removes it and its storage.
 */
import {
  PLUGIN_STORAGE_QUOTAS,
  type ApiError,
  type Id,
  type InstalledPlugin,
  type Integration,
  type IntegrationConfig,
  type integrationsApi,
} from '../../contract/index.ts';
import { ApiFailure } from '../../errors.ts';
import { INTEGRATIONS_ERRORS, integrationsSeed, createIntegrationsMocks } from '../../../mocks/integrations.mock.ts';
import { logParamsOf } from '../backend.ts';
import type { MockFeature, MockFragment } from './context.ts';

const fail = (error: ApiError): never => {
  throw new ApiFailure(error.error);
};

/** Required text and select settings must be filled. */
function checkedConfig(integration: Integration, config: IntegrationConfig): IntegrationConfig {
  for (const field of integration.configFields) {
    if (field.kind === 'switch' || !field.required) continue;
    const value = config[field.id];
    if (typeof value !== 'string' || value.trim() === '') fail(INTEGRATIONS_ERRORS.configMissing);
  }
  return Object.fromEntries(
    integration.configFields.flatMap((field) => (field.id in config ? [[field.id, config[field.id]]] : [])),
  ) as IntegrationConfig;
}

const sameSet = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((item) => b.includes(item));

export const createIntegrationsMock: MockFeature<typeof integrationsApi> = (mock) => {
  const variants = mock.data.endpoints;
  const seed = integrationsSeed();
  let directory: readonly Integration[] = seed.directory;
  let plugins: readonly InstalledPlugin[] = seed.plugins;
  const storage = new Map<Id, Map<string, string>>(
    Object.entries(seed.storage).map(([pluginId, entries]) => [pluginId, new Map(Object.entries(entries))]),
  );

  const find = (integrationId: Id): Integration =>
    directory.find((entry) => entry.id === integrationId) ?? fail(INTEGRATIONS_ERRORS.notFound);
  const put = (integration: Integration): Integration => {
    directory = directory.map((entry) => (entry.id === integration.id ? integration : entry));
    return integration;
  };
  const findPlugin = (pluginId: Id): InstalledPlugin =>
    plugins.find((entry) => entry.id === pluginId) ?? fail(INTEGRATIONS_ERRORS.pluginNotFound);
  const storeOf = (pluginId: Id): Map<string, string> => {
    const plugin = findPlugin(pluginId);
    if (!plugin.manifest.permissions.includes('storage')) fail(INTEGRATIONS_ERRORS.noStorage);
    let entries = storage.get(plugin.id);
    if (entries === undefined) {
      entries = new Map();
      storage.set(plugin.id, entries);
    }
    return entries;
  };
  const entriesOf = (entries: Map<string, string>) => ({ entries: Object.fromEntries(entries) });

  return {
    listIntegrations: (params, ctx) =>
      mock.query('listIntegrations', undefined, logParamsOf(params), ctx, variants.listIntegrations, (mode) => {
        if (mode === 'empty') return variants.listIntegrations.empty;
        const { q, category, installed } = params.query;
        const words = (q ?? '').trim().toLocaleLowerCase();
        return {
          integrations: directory.filter(
            (entry) =>
              (category === undefined || entry.category === category) &&
              (installed !== true || entry.installation !== null) &&
              (words === '' ||
                entry.name.toLocaleLowerCase().includes(words) ||
                entry.summary.toLocaleLowerCase().includes(words) ||
                entry.publisher.name.toLocaleLowerCase().includes(words)),
          ),
        };
      }),

    getIntegration: (params, ctx) =>
      mock.query('getIntegration', undefined, logParamsOf(params), ctx, variants.getIntegration, () =>
        find(params.path.integrationId),
      ),

    installIntegration: (params, ctx) =>
      mock.mutation('installIntegration', logParamsOf(params), ctx, variants.installIntegration, () => {
        const integration = find(params.path.integrationId);
        if (integration.installation !== null) fail(INTEGRATIONS_ERRORS.alreadyInstalled);
        if (!sameSet(params.body.scopes, integration.scopes)) fail(INTEGRATIONS_ERRORS.scopesMismatch);
        const installedAt = mock.iso();
        const config = checkedConfig(integration, params.body.config);
        if (integration.plugin !== null) {
          plugins = [
            ...plugins,
            {
              id: integration.plugin.id,
              integrationId: integration.id,
              manifest: integration.plugin,
              enabled: true,
              installedAt,
            },
          ];
        }
        return put({
          ...integration,
          installation: { installedAt, grantedScopes: integration.scopes, config, status: 'active' },
        });
      }),

    updateIntegration: (params, ctx) =>
      mock.mutation('updateIntegration', logParamsOf(params), ctx, variants.updateIntegration, () => {
        const integration = find(params.path.integrationId);
        const { installation } = integration;
        if (installation === null) return fail(INTEGRATIONS_ERRORS.notInstalled);
        return put({
          ...integration,
          installation: { ...installation, config: checkedConfig(integration, params.body.config), status: 'active' },
        });
      }),

    uninstallIntegration: (params, ctx) =>
      mock.mutation('uninstallIntegration', logParamsOf(params), ctx, variants.uninstallIntegration, () => {
        const integration = find(params.path.integrationId);
        if (integration.installation === null) fail(INTEGRATIONS_ERRORS.notInstalled);
        if (integration.plugin !== null) {
          const pluginId = integration.plugin.id;
          plugins = plugins.filter((entry) => entry.id !== pluginId);
          storage.delete(pluginId);
        }
        return put({ ...integration, installation: null });
      }),

    listPlugins: (_params, ctx) =>
      mock.query('listPlugins', undefined, null, ctx, variants.listPlugins, (mode) =>
        mode === 'empty' ? variants.listPlugins.empty : { plugins },
      ),

    getPluginBundle: (params, ctx) =>
      mock.query('getPluginBundle', undefined, logParamsOf(params), ctx, variants.getPluginBundle, () => {
        const plugin = findPlugin(params.path.pluginId);
        return { pluginId: plugin.id, version: plugin.manifest.version, source: seed.sources[plugin.id] ?? '' };
      }),

    updatePlugin: (params, ctx) =>
      mock.mutation('updatePlugin', logParamsOf(params), ctx, variants.updatePlugin, () => {
        const plugin = { ...findPlugin(params.path.pluginId), enabled: params.body.enabled };
        plugins = plugins.map((entry) => (entry.id === plugin.id ? plugin : entry));
        return plugin;
      }),

    getPluginStorage: (params, ctx) =>
      mock.query('getPluginStorage', undefined, logParamsOf(params), ctx, variants.getPluginStorage, () =>
        entriesOf(storeOf(params.path.pluginId)),
      ),

    // The key and value are the plugin's data: never logged.
    setPluginStorageItem: (params, ctx) =>
      mock.mutation(
        'setPluginStorageItem',
        logParamsOf({ path: params.path }),
        ctx,
        variants.setPluginStorageItem,
        () => {
          const entries = storeOf(params.path.pluginId);
          const { key, value } = params.body;
          if (value === null) entries.delete(key);
          else {
            if (value.length > PLUGIN_STORAGE_QUOTAS.value) fail(INTEGRATIONS_ERRORS.storageQuota);
            if (!entries.has(key) && entries.size >= PLUGIN_STORAGE_QUOTAS.keys) fail(INTEGRATIONS_ERRORS.storageQuota);
            entries.set(key, value);
          }
          return entriesOf(entries);
        },
      ),
    // @gen:handlers
  };
};

/** Integrations's fragment for the mock backend's table (./fragments.ts): loaded on the first integrations request. */
export const integrationsMockFragment: MockFragment<typeof integrationsApi> = {
  data: createIntegrationsMocks,
  handlers: createIntegrationsMock,
};
