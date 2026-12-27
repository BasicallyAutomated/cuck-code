/**
 * Demo data for `pnpm server:seed`: the demo directory (./catalog.ts) when the catalog is empty, and for the demo and
 * conformance accounts in each organisation the Ticket desk service, the two sample plugins and the Quick note's
 * stored note, so the Integrations tab and the plugin endpoints have something to show. Idempotent: a catalog that
 * has entries is left alone, and an account that has any installation in an organisation is skipped.
 */
import type { AppServices } from '../../core/module.ts';
import { DEMO_CATALOG, QUICK_NOTE_MANIFEST, assertValidCatalog } from './catalog.ts';
import { integrationsDb } from './repo.ts';

const NOTE = 'Ask about the Q3 launch dates\nShare the habit tracker with Robin';

/**
 * The demo people's memberships (the archived auth and orgs modules' tables; the integrations tests seed with it),
 * read by their columns here so this module imports neither cut module.
 */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
type DemoTables = {
  users: { id: string; email_normalized: string };
  org_members: { org_id: string; user_id: string };
};

async function demoMemberships(services: AppServices): Promise<{ userId: string; orgId: string }[]> {
  const db = services.db.$extendTables<DemoTables>();
  const found: { userId: string; orgId: string }[] = [];
  for (const email of ['demo@example.com', 'conformance@example.com']) {
    const user = await db.selectFrom('users').select('id').where('email_normalized', '=', email).executeTakeFirst();
    if (user === undefined) continue;
    const orgs = await db.selectFrom('org_members').select('org_id').where('user_id', '=', user.id).execute();
    for (const org of orgs) found.push({ userId: user.id, orgId: org.org_id });
  }
  return found;
}

/** The demo directory, when the catalog is empty (both modes: local mode's directory is the same global table). */
export async function seedCatalog(services: AppServices): Promise<void> {
  const db = integrationsDb(services.db);
  const now = services.now();
  assertValidCatalog(DEMO_CATALOG);
  const has = await db.selectFrom('integration_catalog').select('id').limit(1).executeTakeFirst();
  if (has === undefined) {
    await db
      .insertInto('integration_catalog')
      .values(
        DEMO_CATALOG.map((entry) => ({
          id: entry.id,
          kind: entry.kind,
          name: entry.name,
          summary: entry.summary,
          description: entry.description,
          category: entry.category,
          publisher: JSON.stringify(entry.publisher),
          scopes: [...entry.scopes],
          plugin: entry.plugin === null ? null : JSON.stringify(entry.plugin),
          config_fields: JSON.stringify(entry.configFields),
          bundle_source: entry.bundleSource,
          created_at: now,
        })),
      )
      .execute();
  }
}

export async function seedIntegrations(services: AppServices): Promise<void> {
  // System scope: the catalog is global, and the installs are written for every demo organisation.
  const db = integrationsDb(services.db);
  const now = services.now();
  await seedCatalog(services);

  const demoIds = new Set(DEMO_CATALOG.map((entry) => entry.id));
  for (const { userId, orgId } of await demoMemberships(services)) {
    const installed = await db
      .selectFrom('integration_installs')
      .select('integration_id')
      .where('org_id', '=', orgId)
      .where('user_id', '=', userId)
      .executeTakeFirst();
    if (installed !== undefined) continue;
    const installs = [
      { id: 'int-ticket-desk', config: { project: 'SUP', priority: 'normal', notify: true } },
      { id: 'int-word-count', config: {} },
      { id: 'int-quick-note', config: {} },
    ].filter((install) => demoIds.has(install.id));
    for (const install of installs) {
      const entry = DEMO_CATALOG.find((candidate) => candidate.id === install.id);
      if (entry === undefined) continue;
      // The demo directory may have been replaced by the deployment's own: install only what exists.
      const exists = await db
        .selectFrom('integration_catalog')
        .select('id')
        .where('id', '=', entry.id)
        .executeTakeFirst();
      if (exists === undefined) continue;
      await db
        .insertInto('integration_installs')
        .values({
          org_id: orgId,
          user_id: userId,
          integration_id: entry.id,
          installed_at: now,
          granted_scopes: [...entry.scopes],
          config: JSON.stringify(install.config),
          status: 'active',
          plugin_enabled: true,
        })
        .execute();
    }
    await db
      .insertInto('plugin_storage')
      .values({ org_id: orgId, user_id: userId, plugin_id: QUICK_NOTE_MANIFEST.id, key: 'note', value: NOTE })
      .onConflict((oc) => oc.doNothing())
      .execute();
  }
}
