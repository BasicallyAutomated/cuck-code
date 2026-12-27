/**
 * The integrations API on the MockBackend: the directory's filters, installing only with exactly the scopes asked for
 * and the required settings, a plugin integration installing and removing its plugin and storage, plugins on/off, a
 * plugin's bundle, and its storage behind its `storage` permission and quotas.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { PLUGIN_STORAGE_QUOTAS } from '../../../../src/api/contract/index.ts';
import {
  INTEGRATIONS_ERRORS,
  PLUGIN_INTEGRATION_IDS,
  QUICK_NOTE_MANIFEST,
  QUICK_NOTE_SOURCE,
  WORD_COUNT_MANIFEST,
} from '../../../../src/mocks/integrations.mock.ts';
import { backend, ctx, data, disposeMockBackends, failure } from '../../api/mock-harness.ts';

afterEach(() => {
  disposeMockBackends();
});

describe('integrations (MockBackend)', () => {
  it('filters the directory by words, category and installed', async () => {
    const api = backend();
    const all = await api.listIntegrations({}, ctx());
    expect(all.integrations.length).toBeGreaterThan(6);
    const words = await api.listIntegrations({ q: 'ticket' }, ctx());
    expect(words.integrations.map((entry) => entry.id)).toEqual(['int-ticket-desk']);
    const files = await api.listIntegrations({ category: 'files' }, ctx());
    expect(files.integrations.every((entry) => entry.category === 'files')).toBe(true);
    const installed = await api.listIntegrations({ installed: true }, ctx());
    expect(installed.integrations.every((entry) => entry.installation !== null)).toBe(true);
    await expect(backend({ mock: 'empty' }).listIntegrations({}, ctx())).resolves.toEqual({ integrations: [] });
    expect(await failure(backend({ mock: 'listIntegrations:error' }).listIntegrations({}, ctx()))).toEqual(
      data.endpoints.listIntegrations.error.error,
    );
  });

  it('installs only with exactly the scopes asked for and the required settings', async () => {
    const api = backend();
    expect(await failure(api.installIntegration('int-crm', { scopes: ['messages:read'], config: {} }, ctx()))).toEqual(
      INTEGRATIONS_ERRORS.scopesMismatch.error,
    );
    const installed = await api.installIntegration(
      'int-crm',
      { scopes: ['conversations:read', 'messages:read'], config: {} },
      ctx(),
    );
    expect(installed.installation).toMatchObject({
      status: 'active',
      grantedScopes: ['conversations:read', 'messages:read'],
    });
    expect(await failure(api.installIntegration('int-crm', { scopes: installed.scopes, config: {} }, ctx()))).toEqual(
      INTEGRATIONS_ERRORS.alreadyInstalled.error,
    );
    // The code host needs its organization.
    await api.uninstallIntegration('int-code-host', ctx());
    const scopes = (await api.getIntegration('int-code-host', ctx())).scopes;
    expect(await failure(api.installIntegration('int-code-host', { scopes, config: { org: ' ' } }, ctx()))).toEqual(
      INTEGRATIONS_ERRORS.configMissing.error,
    );
    const fixed = await api.installIntegration('int-code-host', { scopes, config: { org: 'acme', stray: 'x' } }, ctx());
    expect(fixed.installation?.config).toEqual({ org: 'acme' });
  });

  it('configures and uninstalls', async () => {
    const api = backend();
    const saved = await api.updateIntegration(
      'int-ticket-desk',
      { config: { project: 'OPS', priority: 'high', notify: false } },
      ctx(),
    );
    expect(saved.installation?.config).toEqual({ project: 'OPS', priority: 'high', notify: false });
    const removed = await api.uninstallIntegration('int-ticket-desk', ctx());
    expect(removed.installation).toBeNull();
    expect(await failure(api.updateIntegration('int-ticket-desk', { config: {} }, ctx()))).toEqual(
      INTEGRATIONS_ERRORS.notInstalled.error,
    );
  });

  it('a plugin integration installs and removes its plugin, its bundle and its storage', async () => {
    const api = backend();
    const plugins = await api.listPlugins(ctx());
    expect(plugins.plugins.map((plugin) => plugin.id)).toEqual([WORD_COUNT_MANIFEST.id, QUICK_NOTE_MANIFEST.id]);
    // Each knows the directory entry that installed it (not its own id): uninstalling goes through that one.
    expect(plugins.plugins.map((plugin) => plugin.integrationId)).toEqual([
      PLUGIN_INTEGRATION_IDS.wordCount,
      PLUGIN_INTEGRATION_IDS.quickNote,
    ]);
    await expect(api.getPluginBundle(QUICK_NOTE_MANIFEST.id, ctx())).resolves.toEqual({
      pluginId: QUICK_NOTE_MANIFEST.id,
      version: '1.0.0',
      source: QUICK_NOTE_SOURCE,
    });
    await api.uninstallIntegration(PLUGIN_INTEGRATION_IDS.quickNote, ctx());
    expect((await api.listPlugins(ctx())).plugins.map((plugin) => plugin.id)).toEqual([WORD_COUNT_MANIFEST.id]);
    expect(await failure(api.getPluginStorage(QUICK_NOTE_MANIFEST.id, ctx()))).toEqual(
      INTEGRATIONS_ERRORS.pluginNotFound.error,
    );
    await api.installIntegration(PLUGIN_INTEGRATION_IDS.quickNote, { scopes: [], config: {} }, ctx());
    expect((await api.listPlugins(ctx())).plugins.at(-1)).toMatchObject({
      id: QUICK_NOTE_MANIFEST.id,
      integrationId: PLUGIN_INTEGRATION_IDS.quickNote,
    });
    // Reinstalled: a fresh, empty storage.
    await expect(api.getPluginStorage(QUICK_NOTE_MANIFEST.id, ctx())).resolves.toEqual({ entries: {} });
  });

  it('turns a plugin off and on', async () => {
    const api = backend();
    await expect(api.updatePlugin(WORD_COUNT_MANIFEST.id, { enabled: false }, ctx())).resolves.toMatchObject({
      enabled: false,
    });
    expect((await api.listPlugins(ctx())).plugins.find((plugin) => plugin.id === WORD_COUNT_MANIFEST.id)?.enabled).toBe(
      false,
    );
  });

  it('a plugin’s storage needs its storage permission and stays within the quotas', async () => {
    const api = backend();
    expect(await failure(api.getPluginStorage(WORD_COUNT_MANIFEST.id, ctx()))).toEqual(
      INTEGRATIONS_ERRORS.noStorage.error,
    );
    const id = QUICK_NOTE_MANIFEST.id;
    await expect(api.setPluginStorageItem(id, { key: 'a', value: '1' }, ctx())).resolves.toMatchObject({
      entries: { a: '1' },
    });
    await expect(api.setPluginStorageItem(id, { key: 'a', value: null }, ctx())).resolves.not.toHaveProperty(
      'entries.a',
    );
    expect(
      await failure(
        api.setPluginStorageItem(id, { key: 'big', value: 'x'.repeat(PLUGIN_STORAGE_QUOTAS.value + 1) }, ctx()),
      ),
    ).toEqual(INTEGRATIONS_ERRORS.storageQuota.error);
  });
});
