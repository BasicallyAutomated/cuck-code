/**
 * Integrations over HTTP: the zod schemas HttpBackend validates the answers with (each infers its contract type). A
 * plugin manifest is checked by the contract's own validator (`validatePluginManifest`, the rules a server applies
 * too) rather than a second copy of them in zod; its JSON Schema below documents it in OpenAPI.
 */
import * as z from 'zod';
import {
  API_SCOPES,
  INTEGRATION_CATEGORIES,
  pluginManifestJsonSchema,
  validatePluginManifest,
  type IntegrationKind,
  type integrationsApi,
  type PluginManifest,
} from '../../contract/index.ts';
import { exactPartial, id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

const KINDS = ['service', 'plugin'] as const satisfies readonly IntegrationKind[];

const scope = z.enum(API_SCOPES);

/** A manifest the validator accepts (the OpenAPI component documents its outline). */
export const pluginManifestSchema = z
  .custom<PluginManifest>((value) => validatePluginManifest(value).ok)
  .meta(pluginManifestJsonSchema());

const configValue = z.union([z.string(), z.boolean()]);
const config = z.record(z.string(), configValue).readonly();

const fieldBase = { id: z.string().min(1), label: z.string(), ...exactPartial({ description: z.string() }) };

export const integrationConfigFieldSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('text'),
      ...fieldBase,
      required: z.boolean(),
      ...exactPartial({ placeholder: z.string() }),
    })
    .readonly(),
  z
    .object({
      kind: z.literal('select'),
      ...fieldBase,
      required: z.boolean(),
      options: z.array(z.object({ value: z.string(), label: z.string() }).readonly()).readonly(),
    })
    .readonly(),
  z.object({ kind: z.literal('switch'), ...fieldBase }).readonly(),
]);

export const integrationInstallationSchema = z
  .object({
    installedAt: timestamp,
    grantedScopes: z.array(scope).readonly(),
    config,
    status: z.enum(['active', 'needs_attention']),
  })
  .readonly();

export const integrationSchema = z
  .object({
    id,
    kind: z.enum(KINDS),
    name: z.string(),
    summary: z.string(),
    description: z.string(),
    category: z.enum(INTEGRATION_CATEGORIES),
    publisher: z.object({ name: z.string(), verified: z.boolean(), url: z.string().nullable() }).readonly(),
    scopes: z.array(scope).readonly(),
    plugin: pluginManifestSchema.nullable(),
    configFields: z.array(integrationConfigFieldSchema).readonly(),
    installation: integrationInstallationSchema.nullable(),
  })
  .readonly();

export const integrationListSchema = z.object({ integrations: z.array(integrationSchema).readonly() }).readonly();

export const installIntegrationRequestSchema = z.object({ scopes: z.array(scope).readonly(), config }).readonly();

export const updateIntegrationRequestSchema = z.object({ config }).readonly();

export const installedPluginSchema = z
  .object({ id, integrationId: id, manifest: pluginManifestSchema, enabled: z.boolean(), installedAt: timestamp })
  .readonly();

export const installedPluginListSchema = z.object({ plugins: z.array(installedPluginSchema).readonly() }).readonly();

export const pluginPatchSchema = z.object({ enabled: z.boolean() }).readonly();

export const pluginBundleSchema = z.object({ pluginId: id, version: z.string(), source: z.string() }).readonly();

export const pluginStorageSchema = z.object({ entries: z.record(z.string(), z.string()).readonly() }).readonly();

export const setPluginStorageRequestSchema = z
  .object({ key: z.string().min(1), value: z.string().nullable() })
  .readonly();

// @gen:schemas

export const integrationsHttp = {
  listIntegrations: integrationListSchema,
  getIntegration: integrationSchema,
  installIntegration: integrationSchema,
  updateIntegration: integrationSchema,
  uninstallIntegration: integrationSchema,
  listPlugins: installedPluginListSchema,
  getPluginBundle: pluginBundleSchema,
  updatePlugin: installedPluginSchema,
  getPluginStorage: pluginStorageSchema,
  setPluginStorageItem: pluginStorageSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof integrationsApi>;
