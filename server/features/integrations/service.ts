/**
 * The integrations module's behaviour: the directory as one person sees it, installing with consent (exactly the
 * integration's scopes), settings, uninstalling, installed plugins and their storage. Every function takes the
 * request's tenant handle and the person; installations and storage are theirs alone.
 */
import { sql } from 'kysely';
import {
  PLUGIN_STORAGE_QUOTAS,
  type InstalledPlugin,
  type InstalledPluginList,
  type Integration,
  type IntegrationConfig,
  type IntegrationConfigField,
  type IntegrationList,
  type IntegrationQuery,
  type PluginBundle,
  type PluginManifest,
  type PluginStorage,
} from '../../../src/api/contract/index.ts';
import { containsInsensitive, containsPattern } from '../../core/db/portable.ts';
import { HttpError, conflict, forbidden, notFound, validation } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import {
  scopesOf,
  toInstalledPlugin,
  toIntegration,
  type CatalogRow,
  type InstallRow,
  type IntegrationsDb,
} from './repo.ts';

export interface Actor {
  readonly userId: string;
  readonly orgId: string;
}

/** The longest a text setting may be. */
export const CONFIG_TEXT_MAX = 500;
/** The longest key a plugin may store under. */
export const PLUGIN_KEY_MAX = 200;

const sameSet = (a: readonly string[], b: readonly string[]): boolean =>
  new Set(a).size === new Set(b).size && a.every((item) => b.includes(item));

// ── Reading ─────────────────────────────────────────────────────────────────────────────────────────

async function installOf(db: IntegrationsDb, actor: Actor, integrationId: string): Promise<InstallRow | null> {
  return (
    (await db
      .selectFrom('integration_installs')
      .selectAll()
      .where('integration_id', '=', integrationId)
      .where('user_id', '=', actor.userId)
      .executeTakeFirst()) ?? null
  );
}

async function catalogEntry(db: IntegrationsDb, integrationId: string): Promise<CatalogRow> {
  const row = await db.selectFrom('integration_catalog').selectAll().where('id', '=', integrationId).executeTakeFirst();
  if (row === undefined) throw notFound('The integration');
  return row;
}

export async function listIntegrations(
  db: IntegrationsDb,
  actor: Actor,
  query: IntegrationQuery,
): Promise<IntegrationList> {
  let select = db.selectFrom('integration_catalog').selectAll().orderBy('name').orderBy('id');
  if (query.category !== undefined) select = select.where('category', '=', query.category);
  const words = (query.q ?? '').trim();
  if (words !== '') {
    const pattern = containsPattern(words);
    // `->>` reads the JSON on both dialects (SQLite 3.38 and later).
    select = select.where((eb) =>
      eb.or([
        containsInsensitive(db, eb.ref('name'), pattern),
        containsInsensitive(db, eb.ref('summary'), pattern),
        containsInsensitive(db, sql`publisher ->> 'name'`, pattern),
      ]),
    );
  }
  const [rows, installs] = await Promise.all([
    select.execute(),
    db.selectFrom('integration_installs').selectAll().where('user_id', '=', actor.userId).execute(),
  ]);
  const mine = new Map(installs.map((install) => [install.integration_id, install]));
  const entries = rows
    .map((row) => toIntegration(row, mine.get(row.id) ?? null))
    .filter((entry) => query.installed !== true || entry.installation !== null);
  return { integrations: entries };
}

export async function getIntegration(db: IntegrationsDb, actor: Actor, integrationId: string): Promise<Integration> {
  const row = await catalogEntry(db, integrationId);
  return toIntegration(row, await installOf(db, actor, row.id));
}

// ── Installing ──────────────────────────────────────────────────────────────────────────────────────

/**
 * The settings as stored: only the fields the integration declared, each of the right type, required text and
 * select fields filled, a select's value one of its options.
 */
export function checkedConfig(fields: readonly IntegrationConfigField[], config: IntegrationConfig): IntegrationConfig {
  const out: Record<string, string | boolean> = {};
  for (const field of fields) {
    const value = config[field.id];
    if (field.kind === 'switch') {
      if (value !== undefined) {
        if (typeof value !== 'boolean') throw validation(`'${field.label}' is on or off.`);
        out[field.id] = value;
      }
      continue;
    }
    if (value === undefined || (typeof value === 'string' && value.trim() === '')) {
      if (field.required) throw validation(`'${field.label}' is required.`);
      continue;
    }
    if (typeof value !== 'string' || value.length > CONFIG_TEXT_MAX) {
      throw validation(`'${field.label}' is text of at most ${String(CONFIG_TEXT_MAX)} characters.`);
    }
    if (field.kind === 'select' && !field.options.some((option) => option.value === value)) {
      throw validation(`'${field.label}' is not one of its options.`);
    }
    out[field.id] = field.kind === 'text' ? value.trim() : value;
  }
  return out;
}

export async function installIntegration(
  db: IntegrationsDb,
  services: AppServices,
  actor: Actor,
  integrationId: string,
  request: { readonly scopes: readonly string[]; readonly config: IntegrationConfig },
): Promise<Integration> {
  const row = await catalogEntry(db, integrationId);
  if ((await installOf(db, actor, row.id)) !== null) throw conflict('It is already installed.');
  // Consent is all or nothing: the person grants exactly what the integration asks for.
  if (!sameSet(request.scopes, scopesOf(row.scopes))) {
    throw validation('Grant exactly the scopes the integration asks for.');
  }
  const fields = (
    typeof row.config_fields === 'string' ? JSON.parse(row.config_fields) : row.config_fields
  ) as readonly IntegrationConfigField[];
  const config = checkedConfig(fields, request.config);
  const install = await db
    .insertInto('integration_installs')
    .values({
      org_id: actor.orgId,
      user_id: actor.userId,
      integration_id: row.id,
      installed_at: services.now(),
      granted_scopes: scopesOf(row.scopes),
      config: JSON.stringify(config),
      status: 'active',
      plugin_enabled: true,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  await services.hooks.emitEvent(db, {
    orgId: actor.orgId,
    type: 'integration.installed',
    audience: [actor.userId],
    data: { integration: { id: row.id, title: row.name }, installedBy: actor.userId },
  });
  return toIntegration(row, install);
}

export async function updateIntegration(
  db: IntegrationsDb,
  actor: Actor,
  integrationId: string,
  request: { readonly config: IntegrationConfig },
): Promise<Integration> {
  const row = await catalogEntry(db, integrationId);
  if ((await installOf(db, actor, row.id)) === null) throw conflict('It is not installed.');
  const fields = (
    typeof row.config_fields === 'string' ? JSON.parse(row.config_fields) : row.config_fields
  ) as readonly IntegrationConfigField[];
  const install = await db
    .updateTable('integration_installs')
    .set({ config: JSON.stringify(checkedConfig(fields, request.config)), status: 'active' })
    .where('integration_id', '=', row.id)
    .where('user_id', '=', actor.userId)
    .returningAll()
    .executeTakeFirstOrThrow();
  return toIntegration(row, install);
}

/** Removes the installation (and a plugin's storage with it); answers the entry as it is now: not installed. */
export async function uninstallIntegration(
  db: IntegrationsDb,
  services: AppServices,
  actor: Actor,
  integrationId: string,
): Promise<Integration> {
  const row = await catalogEntry(db, integrationId);
  const removed = await db
    .deleteFrom('integration_installs')
    .where('integration_id', '=', row.id)
    .where('user_id', '=', actor.userId)
    .returning('integration_id')
    .executeTakeFirst();
  if (removed === undefined) throw conflict('It is not installed.');
  if (row.plugin !== null) {
    const manifest = (typeof row.plugin === 'string' ? JSON.parse(row.plugin) : row.plugin) as PluginManifest;
    await db
      .deleteFrom('plugin_storage')
      .where('plugin_id', '=', manifest.id)
      .where('user_id', '=', actor.userId)
      .execute();
  }
  await services.hooks.emitEvent(db, {
    orgId: actor.orgId,
    type: 'integration.uninstalled',
    audience: [actor.userId],
    data: { integration: { id: row.id, title: row.name }, uninstalledBy: actor.userId },
  });
  return toIntegration(row, null);
}

// ── Plugins ─────────────────────────────────────────────────────────────────────────────────────────

/** The person's installed plugin `pluginId` (its manifest id), with its directory row. */
async function installedPlugin(db: IntegrationsDb, actor: Actor, pluginId: string) {
  const row = await db
    .selectFrom('integration_catalog')
    .selectAll()
    .where(sql<boolean>`plugin ->> 'id' = ${pluginId}`)
    .executeTakeFirst();
  const install = row === undefined ? null : await installOf(db, actor, row.id);
  if (row === undefined || install === null) throw notFound('The plugin');
  return { row, install, plugin: toInstalledPlugin(row, install) };
}

export async function listPlugins(db: IntegrationsDb, actor: Actor): Promise<InstalledPluginList> {
  const rows = await db
    .selectFrom('integration_installs')
    .innerJoin('integration_catalog', 'integration_catalog.id', 'integration_installs.integration_id')
    .selectAll('integration_catalog')
    .select([
      'integration_installs.installed_at as i_installed_at',
      'integration_installs.plugin_enabled as i_plugin_enabled',
    ])
    .where('integration_installs.user_id', '=', actor.userId)
    .where('integration_catalog.kind', '=', 'plugin')
    .orderBy('integration_installs.installed_at')
    .orderBy('integration_catalog.id')
    .execute();
  const plugins: InstalledPlugin[] = rows.map((row) => {
    const manifest = (typeof row.plugin === 'string' ? JSON.parse(row.plugin) : row.plugin) as PluginManifest;
    return {
      id: manifest.id,
      integrationId: row.id,
      manifest,
      enabled: row.i_plugin_enabled,
      installedAt: row.i_installed_at.toISOString(),
    };
  });
  return { plugins };
}

export async function getPluginBundle(db: IntegrationsDb, actor: Actor, pluginId: string): Promise<PluginBundle> {
  const { row, plugin } = await installedPlugin(db, actor, pluginId);
  return { pluginId: plugin.id, version: plugin.manifest.version, source: row.bundle_source ?? '' };
}

export async function updatePlugin(
  db: IntegrationsDb,
  actor: Actor,
  pluginId: string,
  patch: { readonly enabled: boolean },
): Promise<InstalledPlugin> {
  const { row } = await installedPlugin(db, actor, pluginId);
  const install = await db
    .updateTable('integration_installs')
    .set({ plugin_enabled: patch.enabled })
    .where('integration_id', '=', row.id)
    .where('user_id', '=', actor.userId)
    .returningAll()
    .executeTakeFirstOrThrow();
  return toInstalledPlugin(row, install);
}

async function storageOf(db: IntegrationsDb, actor: Actor, pluginId: string): Promise<PluginStorage> {
  const rows = await db
    .selectFrom('plugin_storage')
    .select(['key', 'value'])
    .where('plugin_id', '=', pluginId)
    .where('user_id', '=', actor.userId)
    .orderBy('key')
    .execute();
  return { entries: Object.fromEntries(rows.map((entry) => [entry.key, entry.value])) };
}

/** A plugin may store only if its manifest declared `storage` (the bridge checks too; this is the server's say). */
async function storagePlugin(db: IntegrationsDb, actor: Actor, pluginId: string): Promise<string> {
  const { plugin } = await installedPlugin(db, actor, pluginId);
  if (!plugin.manifest.permissions.includes('storage')) {
    throw forbidden('The plugin did not declare the storage permission.');
  }
  return plugin.id;
}

export async function getPluginStorage(db: IntegrationsDb, actor: Actor, pluginId: string): Promise<PluginStorage> {
  return storageOf(db, actor, await storagePlugin(db, actor, pluginId));
}

/** Sets one key (a null value deletes it) within PLUGIN_STORAGE_QUOTAS; answers the whole storage. */
export async function setPluginStorageItem(
  db: IntegrationsDb,
  actor: Actor,
  pluginId: string,
  request: { readonly key: string; readonly value: string | null },
): Promise<PluginStorage> {
  const id = await storagePlugin(db, actor, pluginId);
  const { key, value } = request;
  if (key.length > PLUGIN_KEY_MAX) throw validation(`A key is at most ${String(PLUGIN_KEY_MAX)} characters.`);
  if (value === null) {
    await db
      .deleteFrom('plugin_storage')
      .where('plugin_id', '=', id)
      .where('user_id', '=', actor.userId)
      .where('key', '=', key)
      .execute();
    return storageOf(db, actor, id);
  }
  if (value.length > PLUGIN_STORAGE_QUOTAS.value) {
    throw new HttpError('quota_exceeded', 'The plugin’s storage is full.');
  }
  const held = await db
    .selectFrom('plugin_storage')
    .select('key')
    .where('plugin_id', '=', id)
    .where('user_id', '=', actor.userId)
    .execute();
  if (!held.some((entry) => entry.key === key) && held.length >= PLUGIN_STORAGE_QUOTAS.keys) {
    throw new HttpError('quota_exceeded', 'The plugin’s storage is full.');
  }
  await db
    .insertInto('plugin_storage')
    .values({ org_id: actor.orgId, user_id: actor.userId, plugin_id: id, key, value })
    .onConflict((oc) => oc.columns(['org_id', 'user_id', 'plugin_id', 'key']).doUpdateSet({ value }))
    .execute();
  return storageOf(db, actor, id);
}
