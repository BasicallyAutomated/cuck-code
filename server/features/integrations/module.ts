/**
 * The integrations module (src/api/contract/integrations.ts; docs/recipes/publish-an-integration.md): the directory
 * of services and plugins, installing them with consent, their settings, installed plugins (switch, code bundle) and
 * a plugin's own small storage.
 *
 *  - The directory is global (`integration_catalog`, filled by the operator; the demo seed has sample entries);
 *    installations and storage are a person's own within an organisation.
 *  - Consent is exact: installing needs precisely the scopes the integration asks for (a partial grant is
 *    `validation`), a plugin's grant is its manifest's permissions, and its storage works only if the manifest
 *    declared `storage`, within PLUGIN_STORAGE_QUOTAS. Settings are checked against the integration's field spec.
 *  - Installing and uninstalling emit `integration.installed` / `integration.uninstalled` (to webhooks, through the
 *    `emitEvent` hook). Tokens for a service are minted server to server and never reach the app: this server keeps
 *    the grant, and the token exchange belongs to the service's own backend.
 *
 *   ./repo.ts    tables and views     ./service.ts   the endpoints     ./catalog.ts   the demo directory
 *
 * Removing it: delete this folder and its line in server/features/index.ts.
 */
import * as z from 'zod';
import { INTEGRATION_CATEGORIES } from '../../../src/api/contract/index.ts';
import {
  installedPluginListSchema,
  installedPluginSchema,
  installIntegrationRequestSchema,
  integrationListSchema,
  integrationSchema,
  pluginBundleSchema,
  pluginPatchSchema,
  pluginStorageSchema,
  setPluginStorageRequestSchema,
  updateIntegrationRequestSchema,
} from '../../../src/api/worker/http/integrations.ts';
import { validation } from '../../core/errors.ts';
import { signedIn, type HandlerContext } from '../../core/http/routes.ts';
import { defineModule } from '../../core/module.ts';
import { integrationsDb } from './repo.ts';

import * as integrations from './service.ts';

const listQuery = z.object({
  q: z.string().max(200).optional(),
  category: z.enum(INTEGRATION_CATEGORIES).optional(),
  installed: z.stringbool().optional(),
});

function actorOf(ctx: HandlerContext): integrations.Actor {
  const principal = signedIn(ctx);
  const orgId = principal.org?.id;
  if (orgId === undefined) throw validation('Pick an organisation first.');
  return { userId: principal.userId, orgId };
}

export const integrationsModule = defineModule({
  id: 'integrations',
  migrations: new URL('./migrations/', import.meta.url),

  routes(routes, services) {
    routes.add('listIntegrations', { query: listQuery, response: integrationListSchema }, ({ query, ctx }) =>
      integrations.listIntegrations(integrationsDb(ctx.db), actorOf(ctx), {
        ...(query.q === undefined ? {} : { q: query.q }),
        ...(query.category === undefined ? {} : { category: query.category }),
        ...(query.installed === undefined ? {} : { installed: query.installed }),
      }),
    );
    routes.add('getIntegration', { response: integrationSchema }, ({ path, ctx }) =>
      integrations.getIntegration(integrationsDb(ctx.db), actorOf(ctx), path.integrationId),
    );
    routes.add(
      'installIntegration',
      { body: installIntegrationRequestSchema, response: integrationSchema },
      ({ path, body, ctx }) =>
        integrations.installIntegration(integrationsDb(ctx.db), services, actorOf(ctx), path.integrationId, body),
    );
    routes.add(
      'updateIntegration',
      { body: updateIntegrationRequestSchema, response: integrationSchema },
      ({ path, body, ctx }) =>
        integrations.updateIntegration(integrationsDb(ctx.db), actorOf(ctx), path.integrationId, body),
    );
    routes.add('uninstallIntegration', { response: integrationSchema }, ({ path, ctx }) =>
      integrations.uninstallIntegration(integrationsDb(ctx.db), services, actorOf(ctx), path.integrationId),
    );

    routes.add('listPlugins', { response: installedPluginListSchema }, ({ ctx }) =>
      integrations.listPlugins(integrationsDb(ctx.db), actorOf(ctx)),
    );
    routes.add('getPluginBundle', { response: pluginBundleSchema }, ({ path, ctx }) =>
      integrations.getPluginBundle(integrationsDb(ctx.db), actorOf(ctx), path.pluginId),
    );
    routes.add('updatePlugin', { body: pluginPatchSchema, response: installedPluginSchema }, ({ path, body, ctx }) =>
      integrations.updatePlugin(integrationsDb(ctx.db), actorOf(ctx), path.pluginId, body),
    );
    routes.add('getPluginStorage', { response: pluginStorageSchema }, ({ path, ctx }) =>
      integrations.getPluginStorage(integrationsDb(ctx.db), actorOf(ctx), path.pluginId),
    );
    routes.add(
      'setPluginStorageItem',
      { body: setPluginStorageRequestSchema, response: pluginStorageSchema },
      ({ path, body, ctx }) =>
        integrations.setPluginStorageItem(integrationsDb(ctx.db), actorOf(ctx), path.pluginId, body),
    );
  },
});
