/** Integrations: each HTTP schema infers exactly its contract interface (compile-time equality). */
import { describe, expectTypeOf, it } from 'vitest';
import type * as z from 'zod';
import type {
  InstallIntegrationRequest,
  InstalledPlugin,
  InstalledPluginList,
  Integration,
  IntegrationConfigField,
  IntegrationInstallation,
  IntegrationList,
  PluginBundle,
  PluginManifest,
  PluginPatch,
  PluginStorage,
  SetPluginStorageRequest,
  UpdateIntegrationRequest,
} from '../../../../src/api/contract/index.ts';
import {
  installedPluginListSchema,
  installedPluginSchema,
  installIntegrationRequestSchema,
  integrationConfigFieldSchema,
  integrationInstallationSchema,
  integrationListSchema,
  integrationSchema,
  pluginBundleSchema,
  pluginManifestSchema,
  pluginPatchSchema,
  pluginStorageSchema,
  setPluginStorageRequestSchema,
  updateIntegrationRequestSchema,
} from '../../../../src/api/worker/http/integrations.ts';

describe('integrations schemas ⇄ contract interfaces', () => {
  it('each schema infers exactly its interface', () => {
    expectTypeOf<z.infer<typeof pluginManifestSchema>>().toEqualTypeOf<PluginManifest>();
    expectTypeOf<z.infer<typeof integrationConfigFieldSchema>>().toEqualTypeOf<IntegrationConfigField>();
    expectTypeOf<z.infer<typeof integrationInstallationSchema>>().toEqualTypeOf<IntegrationInstallation>();
    expectTypeOf<z.infer<typeof integrationSchema>>().toEqualTypeOf<Integration>();
    expectTypeOf<z.infer<typeof integrationListSchema>>().toEqualTypeOf<IntegrationList>();
    expectTypeOf<z.infer<typeof installIntegrationRequestSchema>>().toEqualTypeOf<InstallIntegrationRequest>();
    expectTypeOf<z.infer<typeof updateIntegrationRequestSchema>>().toEqualTypeOf<UpdateIntegrationRequest>();
    expectTypeOf<z.infer<typeof installedPluginSchema>>().toEqualTypeOf<InstalledPlugin>();
    expectTypeOf<z.infer<typeof installedPluginListSchema>>().toEqualTypeOf<InstalledPluginList>();
    expectTypeOf<z.infer<typeof pluginPatchSchema>>().toEqualTypeOf<PluginPatch>();
    expectTypeOf<z.infer<typeof pluginBundleSchema>>().toEqualTypeOf<PluginBundle>();
    expectTypeOf<z.infer<typeof pluginStorageSchema>>().toEqualTypeOf<PluginStorage>();
    expectTypeOf<z.infer<typeof setPluginStorageRequestSchema>>().toEqualTypeOf<SetPluginStorageRequest>();
    // @gen:schema-types
  });
});
