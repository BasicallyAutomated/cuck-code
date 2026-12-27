/** The integrations module's tables and the contract views of their rows. */
import type { Kysely } from 'kysely';
import type {
  ApiScope,
  InstalledPlugin,
  Integration,
  IntegrationCategory,
  IntegrationConfig,
  IntegrationConfigField,
  IntegrationKind,
  IntegrationPublisher,
  PluginManifest,
} from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type IntegrationsTables = {
  integration_catalog: {
    id: string;
    kind: IntegrationKind;
    name: string;
    summary: string;
    description: string;
    category: IntegrationCategory;
    /** Written as JSON text; read back parsed. */
    publisher: IntegrationPublisher | string;
    /** A `text[]` on the old hosted database; JSON text of the list on SQLite (read through `scopesOf`). */
    scopes: ApiScope[] | string;
    plugin: PluginManifest | string | null;
    config_fields: readonly IntegrationConfigField[] | string;
    bundle_source: string | null;
    created_at: Date;
  };
  integration_installs: {
    org_id: string;
    user_id: string;
    integration_id: string;
    installed_at: Date;
    /** As `scopes`. */
    granted_scopes: ApiScope[] | string;
    config: IntegrationConfig | string;
    status: 'active' | 'needs_attention';
    plugin_enabled: boolean;
  };
  plugin_storage: {
    org_id: string;
    user_id: string;
    plugin_id: string;
    key: string;
    value: string;
  };
};

export type IntegrationsDb = Kysely<CoreTables & IntegrationsTables>;

export const integrationsDb = (db: Kysely<CoreTables>): IntegrationsDb => db.$extendTables<IntegrationsTables>();

export type CatalogRow = IntegrationsTables['integration_catalog'];
export type InstallRow = IntegrationsTables['integration_installs'];

const parsed = <T>(value: T | string): T => (typeof value === 'string' ? (JSON.parse(value) as T) : value);

/**
 * A scope list as the same array on both dialects: the old hosted database answers a `text[]` as an array; SQLite keeps the JSON text
 * its driver bound (or `{}`, the column's the old hosted database default). Anything that is not a list of strings reads as empty.
 */
export function scopesOf(value: readonly ApiScope[] | string): ApiScope[] {
  let list: unknown = value;
  if (typeof value === 'string') {
    if (value === '{}' || value === '') return [];
    try {
      list = JSON.parse(value);
    } catch {
      return [];
    }
  }
  return Array.isArray(list) && list.every((item) => typeof item === 'string') ? [...(list as ApiScope[])] : [];
}

/** The directory entry as one person sees it (`install`: their installation of it, if any). */
export const toIntegration = (row: CatalogRow, install: InstallRow | null): Integration => ({
  id: row.id,
  kind: row.kind,
  name: row.name,
  summary: row.summary,
  description: row.description,
  category: row.category,
  publisher: parsed(row.publisher),
  scopes: scopesOf(row.scopes),
  plugin: row.plugin === null ? null : parsed(row.plugin),
  configFields: parsed(row.config_fields),
  installation:
    install === null
      ? null
      : {
          installedAt: install.installed_at.toISOString(),
          grantedScopes: scopesOf(install.granted_scopes),
          config: parsed(install.config),
          status: install.status,
        },
});

export function toInstalledPlugin(row: CatalogRow, install: InstallRow): InstalledPlugin {
  const manifest = parsed(row.plugin as PluginManifest | string);
  return {
    id: manifest.id,
    integrationId: row.id,
    manifest,
    enabled: install.plugin_enabled,
    installedAt: install.installed_at.toISOString(),
  };
}
