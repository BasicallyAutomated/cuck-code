/**
 * The integrations API (the Integrations tab; the plugin runtime in src/app/plugins reads the plugin endpoints too):
 *  - the directory: integrations a person can install. A `service` is an outside product acting through the public
 *    API with the scopes the person grants (./scopes.ts); a `plugin` runs inside the app, in the apps sandbox, with
 *    the permissions its manifest declares (./plugin-manifest.ts);
 *  - installing (after the consent screen), configuring and uninstalling one;
 *  - installed plugins: on/off, their code bundle, their own small storage.
 *
 * Granting is the backend's: `installIntegration` records the grant (scopes for a service, the manifest's permissions
 * for a plugin) and answers the integration with its installation; tokens for a service are minted server to server
 * and never reach the app. What a backend must do: docs/recipes/publish-an-integration.md.
 */
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';
import type { PluginManifest } from './plugin-manifest.ts';
import type { ApiScope } from './scopes.ts';

export const INTEGRATION_CATEGORIES = [
  'communication',
  'productivity',
  'developer',
  'files',
  'sales',
  'analytics',
] as const;
export type IntegrationCategory = (typeof INTEGRATION_CATEGORIES)[number];

export type IntegrationKind = 'service' | 'plugin';

/** Who makes it; `verified`: the platform checked the publisher. */
export interface IntegrationPublisher {
  readonly name: string;
  readonly verified: boolean;
  /** Their site (https), shown on the consent screen. */
  readonly url: string | null;
}

/** One setting the integration asks for after install (rendered from this spec; text is data). */
export type IntegrationConfigField =
  | {
      readonly kind: 'text';
      readonly id: string;
      readonly label: string;
      readonly description?: string;
      readonly required: boolean;
      readonly placeholder?: string;
    }
  | {
      readonly kind: 'select';
      readonly id: string;
      readonly label: string;
      readonly description?: string;
      readonly required: boolean;
      readonly options: readonly { readonly value: string; readonly label: string }[];
    }
  | { readonly kind: 'switch'; readonly id: string; readonly label: string; readonly description?: string };

export type IntegrationConfigValue = string | boolean;
export type IntegrationConfig = Readonly<Record<string, IntegrationConfigValue>>;

export interface IntegrationInstallation {
  readonly installedAt: IsoTimestamp;
  /** What the person granted (a service's scopes); a plugin's grant is its manifest's permissions. */
  readonly grantedScopes: readonly ApiScope[];
  readonly config: IntegrationConfig;
  /** `needs_attention`: its settings are incomplete, or the service lost access. */
  readonly status: 'active' | 'needs_attention';
}

/** A directory entry. */
export interface Integration {
  readonly id: Id;
  readonly kind: IntegrationKind;
  readonly name: string;
  /** One line for the card. */
  readonly summary: string;
  /** A paragraph for its details. */
  readonly description: string;
  readonly category: IntegrationCategory;
  readonly publisher: IntegrationPublisher;
  /** A service's scopes (empty for a plugin). */
  readonly scopes: readonly ApiScope[];
  /** A plugin's manifest (null for a service): its permissions are what consent shows. */
  readonly plugin: PluginManifest | null;
  readonly configFields: readonly IntegrationConfigField[];
  readonly installation: IntegrationInstallation | null;
}

export interface IntegrationList {
  readonly integrations: readonly Integration[];
}

/** `GET /v1/integrations` filters: words in the name or summary, a category, installed only. */
export interface IntegrationQuery {
  readonly q?: string;
  readonly category?: IntegrationCategory;
  readonly installed?: boolean;
}

/** `POST …/installation`: exactly the integration's scopes (a partial grant is refused `validation`). */
export interface InstallIntegrationRequest {
  readonly scopes: readonly ApiScope[];
  readonly config: IntegrationConfig;
}

export interface UpdateIntegrationRequest {
  readonly config: IntegrationConfig;
}

/** An installed plugin (installing a `plugin` integration adds one; uninstalling it removes it). */
export interface InstalledPlugin {
  /** The plugin's own id (its manifest's `id`): the plugin endpoints take it. */
  readonly id: Id;
  /** The directory entry (`Integration.id`) that installed it: uninstalling goes through that integration. */
  readonly integrationId: Id;
  readonly manifest: PluginManifest;
  readonly enabled: boolean;
  readonly installedAt: IsoTimestamp;
}

export interface InstalledPluginList {
  readonly plugins: readonly InstalledPlugin[];
}

export interface PluginPatch {
  readonly enabled: boolean;
}

/** The plugin's code: one script, run in the sandbox after the plugin runtime. */
export interface PluginBundle {
  readonly pluginId: Id;
  readonly version: string;
  readonly source: string;
}

/** A plugin's own storage (`storage` permission), per plugin and person. */
export interface PluginStorage {
  readonly entries: Readonly<Record<string, string>>;
}

/** Sets one key; a null value deletes it. */
export interface SetPluginStorageRequest {
  readonly key: string;
  readonly value: string | null;
}

export { PLUGIN_STORAGE_QUOTAS } from '@cuckcode/ui/internal/contract/plugin-quotas.ts';

// @gen:types

export const integrationsApi = defineApi({
  endpoints: {
    listIntegrations: endpoint.get('/v1/integrations').query<IntegrationQuery>().returns<IntegrationList>(),
    getIntegration: endpoint.get('/v1/integrations/:integrationId').returns<Integration>(),
    installIntegration: endpoint
      .post('/v1/integrations/:integrationId/installation')
      .body<InstallIntegrationRequest>()
      .returns<Integration>(),
    updateIntegration: endpoint
      .patch('/v1/integrations/:integrationId/installation')
      .body<UpdateIntegrationRequest>()
      .returns<Integration>(),
    uninstallIntegration: endpoint.delete('/v1/integrations/:integrationId/installation').returns<Integration>(),
    listPlugins: endpoint.get('/v1/plugins').returns<InstalledPluginList>(),
    getPluginBundle: endpoint.get('/v1/plugins/:pluginId/bundle').returns<PluginBundle>(),
    updatePlugin: endpoint.patch('/v1/plugins/:pluginId').body<PluginPatch>().returns<InstalledPlugin>(),
    getPluginStorage: endpoint.get('/v1/plugins/:pluginId/storage').returns<PluginStorage>(),
    setPluginStorageItem: endpoint
      .patch('/v1/plugins/:pluginId/storage')
      .body<SetPluginStorageRequest>()
      .returns<PluginStorage>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    listIntegrations: (query: IntegrationQuery = {}, options?: RequestOptions) =>
      request('listIntegrations', { query }, options),
    getIntegration: (integrationId: Id, options?: RequestOptions) =>
      request('getIntegration', { path: { integrationId } }, options),
    installIntegration: (integrationId: Id, body: InstallIntegrationRequest, options?: RequestOptions) =>
      request('installIntegration', { path: { integrationId }, body }, options),
    updateIntegration: (integrationId: Id, body: UpdateIntegrationRequest, options?: RequestOptions) =>
      request('updateIntegration', { path: { integrationId }, body }, options),
    uninstallIntegration: (integrationId: Id, options?: RequestOptions) =>
      request('uninstallIntegration', { path: { integrationId } }, options),
    listPlugins: (options?: RequestOptions) => request('listPlugins', {}, options),
    getPluginBundle: (pluginId: Id, options?: RequestOptions) =>
      request('getPluginBundle', { path: { pluginId } }, options),
    updatePlugin: (pluginId: Id, body: PluginPatch, options?: RequestOptions) =>
      request('updatePlugin', { path: { pluginId }, body }, options),
    getPluginStorage: (pluginId: Id, options?: RequestOptions) =>
      request('getPluginStorage', { path: { pluginId } }, options),
    setPluginStorageItem: (pluginId: Id, body: SetPluginStorageRequest, options?: RequestOptions) =>
      request('setPluginStorageItem', { path: { pluginId }, body }, options),
    // @gen:client
  }),
});
