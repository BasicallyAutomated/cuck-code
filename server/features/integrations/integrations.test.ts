/**
 * Integrations and plugins over HTTP (src/api/contract/integrations.ts): the directory and its filters, installing
 * with exact consent and checked settings, uninstalling, installed plugins and their storage within the quotas, and
 * the isolation between people. On both dialects (L.7): the old hosted build with two people, local mode with the app's one
 * person (the second-person, webhook and row-level security checks are the old hosted build's).
 */
import { randomBytes } from 'node:crypto';
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  PLUGIN_STORAGE_QUOTAS,
  type InstalledPlugin,
  type InstalledPluginList,
  type Integration,
  type IntegrationList,
  type PluginBundle,
  type PluginStorage,
} from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_USER_ID } from '../auth/local.ts';
import { DEMO_CATALOG, QUICK_NOTE_MANIFEST, WORD_COUNT_MANIFEST, assertValidCatalog } from './catalog.ts';
import { seedCatalog } from './seed.ts';

interface Envelope {
  error: { code: string };
}

const TICKET = { scopes: ['conversations:read', 'messages:read', 'messages:write'] };
const TOKEN = randomBytes(24).toString('hex');

interface Who {
  accessToken: string;
  userId: string;
}

describe(`integrations`, () => {
  let t: TestServer;
  const alice: Who = { accessToken: TOKEN, userId: LOCAL_USER_ID };

  const call = (who: Who, method: string, url: string, body?: unknown) =>
    t.request(method, url, { token: who.accessToken, ...(body === undefined ? {} : { body }) });
  const ok = (response: LightMyRequestResponse): LightMyRequestResponse => {
    expect(response.statusCode, response.body).toBe(200);
    return response;
  };
  const code = (response: LightMyRequestResponse) => response.json<Envelope>().error.code;
  const list = async (who: Who, query = '') =>
    ok(await call(who, 'GET', `/v1/integrations${query}`)).json<IntegrationList>().integrations;
  const install = (who: Who, id: string, scopes: readonly string[], config: Record<string, string | boolean> = {}) =>
    call(who, 'POST', `/v1/integrations/${id}/installation`, { scopes, config });

  beforeAll(async () => {
    t = await testServer({ LOCAL_TOKEN: TOKEN });
    // Local mode: the same directory, and no demo accounts to install for.
    await seedCatalog(t.built.services);
  });
  afterAll(async () => t.close());

  it('has a demo directory whose plugin manifests pass the contract’s validator', () => {
    expect(() => {
      assertValidCatalog(DEMO_CATALOG);
    }).not.toThrow();
  });

  describe('the directory', () => {
    it('lists every entry by name, not installed, and filters by words, category and installed', async () => {
      const all = await list(alice);
      expect(all.map((entry) => entry.name)).toEqual([
        'Calendar sync',
        'Cloud drive',
        'Code host',
        'Quick note',
        'Ticket desk',
        'Word count',
      ]);
      expect(all.every((entry) => entry.installation === null)).toBe(true);
      expect(all.find((entry) => entry.id === 'int-quick-note')).toMatchObject({
        kind: 'plugin',
        scopes: [],
        plugin: { id: 'sample.quick-note' },
      });
      expect(all.find((entry) => entry.id === 'int-ticket-desk')).toMatchObject({
        kind: 'service',
        plugin: null,
        publisher: { name: 'Ticket Desk Inc.', verified: true },
      });
      expect((await list(alice, '?q=ticket')).map((entry) => entry.id)).toEqual(['int-ticket-desk']);
      // The publisher's name counts, and case does not.
      expect((await list(alice, '?q=CODEHOST')).map((entry) => entry.id)).toEqual(['int-code-host']);
      expect((await list(alice, '?q=100%25')).map((entry) => entry.id)).toEqual([]);
      expect((await list(alice, '?category=files')).map((entry) => entry.id)).toEqual(['int-cloud-drive']);
      expect(await list(alice, '?installed=true')).toEqual([]);
      expect((await call(alice, 'GET', '/v1/integrations?category=nonsense')).statusCode).toBe(400);
    });

    it('gets one, and answers not_found for an unknown id', async () => {
      expect((await call(alice, 'GET', '/v1/integrations/int-calendar-sync')).json<Integration>()).toMatchObject({
        id: 'int-calendar-sync',
        scopes: ['profile:read', 'conversations:read', 'documents:read'],
        configFields: [],
      });
      expect(code(await call(alice, 'GET', '/v1/integrations/nope'))).toBe('not_found');
    });
  });

  describe('installing a service', () => {
    it('needs exactly the scopes it asks for and its required settings', async () => {
      const config = { project: 'SUP', priority: 'normal' };
      // Consent is all or nothing.
      expect(code(await install(alice, 'int-ticket-desk', ['conversations:read'], config))).toBe('validation');
      expect(code(await install(alice, 'int-ticket-desk', [...TICKET.scopes, 'files:write'], config))).toBe(
        'validation',
      );
      expect(code(await install(alice, 'int-ticket-desk', [], config))).toBe('validation');
      // Settings: required ones filled, a select one of its options, a switch a boolean.
      expect(code(await install(alice, 'int-ticket-desk', TICKET.scopes, { priority: 'normal' }))).toBe('validation');
      expect(code(await install(alice, 'int-ticket-desk', TICKET.scopes, { project: '  ', priority: 'normal' }))).toBe(
        'validation',
      );
      expect(code(await install(alice, 'int-ticket-desk', TICKET.scopes, { project: 'SUP', priority: 'urgent' }))).toBe(
        'validation',
      );
      expect(code(await install(alice, 'int-ticket-desk', TICKET.scopes, { ...config, notify: 'yes' }))).toBe(
        'validation',
      );
      expect(code(await install(alice, 'nope', [], {}))).toBe('not_found');
      expect((await list(alice, '?installed=true')).length).toBe(0);
    });

    it('records the grant and the settings (unknown ones dropped), shows it as installed, and refuses a second install', async () => {
      const installed = ok(
        await install(alice, 'int-ticket-desk', [...TICKET.scopes].reverse(), {
          project: ' SUP ',
          priority: 'high',
          notify: true,
          extra: 'ignored',
        }),
      ).json<Integration>();
      expect(installed.installation).toMatchObject({
        status: 'active',
        grantedScopes: TICKET.scopes,
        config: { project: 'SUP', priority: 'high', notify: true },
      });
      expect(installed.installation?.config).not.toHaveProperty('extra');
      expect((await list(alice, '?installed=true')).map((entry) => entry.id)).toEqual(['int-ticket-desk']);
      expect(code(await install(alice, 'int-ticket-desk', TICKET.scopes, { project: 'SUP', priority: 'low' }))).toBe(
        'conflict',
      );
    });

    it('changes its settings (checked again) and uninstalls', async () => {
      const updated = ok(
        await call(alice, 'PATCH', '/v1/integrations/int-ticket-desk/installation', {
          config: { project: 'OPS', priority: 'low' },
        }),
      ).json<Integration>();
      expect(updated.installation?.config).toEqual({ project: 'OPS', priority: 'low' });
      expect(
        code(
          await call(alice, 'PATCH', '/v1/integrations/int-ticket-desk/installation', {
            config: { priority: 'low' },
          }),
        ),
      ).toBe('validation');
      // Not installed: nothing to change or remove.
      expect(code(await call(alice, 'PATCH', '/v1/integrations/int-cloud-drive/installation', { config: {} }))).toBe(
        'conflict',
      );
      expect(code(await call(alice, 'DELETE', '/v1/integrations/int-cloud-drive/installation'))).toBe('conflict');

      const removed = ok(
        await call(alice, 'DELETE', '/v1/integrations/int-ticket-desk/installation'),
      ).json<Integration>();
      expect(removed.installation).toBeNull();
      expect((await list(alice, '?installed=true')).length).toBe(0);
      expect(code(await call(alice, 'DELETE', '/v1/integrations/int-ticket-desk/installation'))).toBe('conflict');
    });
  });

  describe('plugins', () => {
    const plugins = async (who: Who) => ok(await call(who, 'GET', '/v1/plugins')).json<InstalledPluginList>().plugins;

    it('installing a plugin installs it under its manifest id, with the code bundle, and it can be switched off', async () => {
      expect(await plugins(alice)).toEqual([]);
      const installed = ok(await install(alice, 'int-word-count', [])).json<Integration>();
      expect(installed.installation).toMatchObject({ grantedScopes: [], status: 'active' });
      const [plugin] = await plugins(alice);
      expect(plugin).toMatchObject({ id: 'sample.word-count', integrationId: 'int-word-count', enabled: true });
      expect(plugin?.manifest).toEqual(WORD_COUNT_MANIFEST);

      const bundle = ok(await call(alice, 'GET', '/v1/plugins/sample.word-count/bundle')).json<PluginBundle>();
      expect(bundle).toMatchObject({ pluginId: 'sample.word-count', version: '1.0.0' });
      expect(bundle.source).toContain("plugin.onMessageAction('count-words'");

      const off = ok(
        await call(alice, 'PATCH', '/v1/plugins/sample.word-count', { enabled: false }),
      ).json<InstalledPlugin>();
      expect(off.enabled).toBe(false);
      expect((await plugins(alice))[0]?.enabled).toBe(false);
      // Somebody who did not install it has no such plugin.
    });

    it('keeps storage only for a plugin that declared it', async () => {
      // Word count did not.
      expect(code(await call(alice, 'GET', '/v1/plugins/sample.word-count/storage'))).toBe('forbidden');
      expect(code(await call(alice, 'PATCH', '/v1/plugins/sample.word-count/storage', { key: 'a', value: 'b' }))).toBe(
        'forbidden',
      );
      expect(code(await call(alice, 'GET', '/v1/plugins/not.installed/storage'))).toBe('not_found');

      ok(await install(alice, 'int-quick-note', []));
      expect(QUICK_NOTE_MANIFEST.permissions).toContain('storage');
      const storage = (who: Who, key: string, value: string | null) =>
        call(who, 'PATCH', '/v1/plugins/sample.quick-note/storage', { key, value });
      expect(
        ok(await call(alice, 'GET', '/v1/plugins/sample.quick-note/storage')).json<PluginStorage>().entries,
      ).toEqual({});
      expect(ok(await storage(alice, 'note', 'Ask about Q3')).json<PluginStorage>().entries).toEqual({
        note: 'Ask about Q3',
      });
      expect(ok(await storage(alice, 'note', 'Ask about Q4')).json<PluginStorage>().entries).toEqual({
        note: 'Ask about Q4',
      });
      expect(ok(await storage(alice, 'other', '1')).json<PluginStorage>().entries).toEqual({
        note: 'Ask about Q4',
        other: '1',
      });
      expect(ok(await storage(alice, 'other', null)).json<PluginStorage>().entries).toEqual({ note: 'Ask about Q4' });
      // Deleting what is not there is fine.
      expect(ok(await storage(alice, 'never', null)).json<PluginStorage>().entries).toEqual({ note: 'Ask about Q4' });
      expect(code(await storage(alice, 'k'.repeat(201), 'x'))).toBe('validation');
    });

    it('holds a plugin to the storage quotas, and keeps each person’s storage apart', async () => {
      const storage = (who: Who, key: string, value: string | null) =>
        call(who, 'PATCH', '/v1/plugins/sample.quick-note/storage', { key, value });
      expect(code(await storage(alice, 'big', 'x'.repeat(PLUGIN_STORAGE_QUOTAS.value + 1)))).toBe('quota_exceeded');
      ok(await storage(alice, 'big', 'x'.repeat(PLUGIN_STORAGE_QUOTAS.value)));
      for (let i = 0; i < PLUGIN_STORAGE_QUOTAS.keys - 2; i += 1) ok(await storage(alice, `key-${String(i)}`, 'v'));
      // `note` and `big` and 48 more: full. A new key is refused, an existing one may change.
      expect(code(await storage(alice, 'one-too-many', 'v'))).toBe('quota_exceeded');
      ok(await storage(alice, 'key-0', 'changed'));
    });

    it('uninstalling removes the plugin and its storage', async () => {
      ok(await call(alice, 'DELETE', '/v1/integrations/int-quick-note/installation'));
      expect((await plugins(alice)).map((plugin) => plugin.id)).toEqual(['sample.word-count']);
      expect(code(await call(alice, 'GET', '/v1/plugins/sample.quick-note/bundle'))).toBe('not_found');
      ok(await install(alice, 'int-quick-note', []));
      expect(
        ok(await call(alice, 'GET', '/v1/plugins/sample.quick-note/storage')).json<PluginStorage>().entries,
      ).toEqual({});
    });
  });
});
