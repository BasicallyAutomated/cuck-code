/**
 * English in parts (src/copy/index.ts): the app starts with src/copy/en/core.ts and each tab's catalog loads with
 * the tab (its manifest's `copy`). These tests keep the parts honest:
 *  - every key a manifest itself shows (route and nav titles, commands, settings section titles, notification kinds,
 *    search sources, tours) is in the start-up catalog: the shell shows them before any tab loaded;
 *  - the start-up catalog and every tab's module put together are exactly the complete catalog (./en/index.ts), and
 *    every tab with a module of its own declares it as its manifest's `copy`;
 *  - `registerCopy` merges a tab's module into the namespace its manifest strings started, and `loadCopy` loads a
 *    module once, again after a failure.
 */
import { describe, expect, it } from 'vitest';
import { FEATURE_REGISTRY } from '../../../src/app/features/registry.ts';
import type { FeatureManifest } from '../../../src/app/features/manifest.ts';
import { loadCopy, registerCopy, t } from '../../../src/copy/index.ts';
import { enCore } from '../../../src/copy/en/core.ts';
import { SERVICE_COPY_PARTS } from '../../../src/copy/en/parts.ts';
import { en } from '../../../src/copy/en/index.ts';
import { mergeCatalog } from '../../../src/copy/merge.ts';

function lookupIn(catalog: unknown, key: string): unknown {
  let node: unknown = catalog;
  for (const part of key.split('.')) {
    if (typeof node !== 'object' || node === null) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return node;
}

/** Every copy key a manifest shows itself (not its lazy parts). */
function manifestKeys(manifest: FeatureManifest): string[] {
  return [
    ...manifest.routes.flatMap((route) => [
      route.titleKey,
      ...(route.sidebarKey === undefined ? [] : [route.sidebarKey]),
    ]),
    ...(manifest.nav === undefined ? [] : [manifest.nav.titleKey]),
    ...(manifest.commands ?? []).flatMap((command) => [
      command.titleKey,
      ...(command.keywordsKey === undefined ? [] : [command.keywordsKey]),
    ]),
    ...(manifest.settingsSections ?? []).map((section) => section.titleKey),
    ...(manifest.notificationKinds ?? []).map((kind) => kind.titleKey),
    ...(manifest.search ?? []).map((source) => source.titleKey),
    ...(manifest.tours ?? []).flatMap((tour) => [
      ...(tour.labelKey === undefined ? [] : [tour.labelKey]),
      ...tour.steps.flatMap((step) => [step.titleKey, step.bodyKey]),
    ]),
  ];
}

const manifests = Object.values(FEATURE_REGISTRY) as readonly FeatureManifest[];

describe('English in parts', () => {
  it('has every key a manifest shows in the start-up catalog', () => {
    for (const manifest of manifests) {
      for (const key of manifestKeys(manifest)) {
        expect(typeof lookupIn(enCore, key), `${manifest.id}: ${key}`).toBe('string');
      }
    }
  });

  it('the start-up catalog and the tabs’ (and services’) modules, put together, are the complete catalog', async () => {
    let assembled: Record<string, unknown> = { ...enCore };
    const loaders = [
      ...manifests.flatMap((manifest) => (manifest.copy === undefined ? [] : [manifest.copy])),
      ...Object.values(SERVICE_COPY_PARTS),
    ];
    for (const load of loaders) {
      for (const [namespace, module] of Object.entries(await load())) {
        const known = assembled[namespace];
        assembled = {
          ...assembled,
          [namespace]: typeof known === 'object' && known !== null ? mergeCatalog(known, module as object) : module,
        };
      }
    }
    expect(assembled).toEqual(en);
  });

  it('keeps no tab’s page copy in the start-up catalog', () => {
    for (const manifest of manifests) {
      if (manifest.copy === undefined) continue;
      const namespace = manifest.id;
      const startup = (enCore as Readonly<Record<string, object>>)[namespace];
      const complete = (en as Readonly<Record<string, object>>)[namespace];
      if (complete === undefined) continue;
      // What the manifest shows may be there; the page's own strings are not.
      expect(JSON.stringify(startup ?? {}).length, namespace).toBeLessThan(JSON.stringify(complete).length);
    }
  });

  it('merges a tab’s module into the namespace its manifest strings started', () => {
    registerCopy({ testTab: { commands: { open: 'Open it' } } });
    registerCopy({ testTab: { page: { title: 'The page' }, commands: { close: 'Close it' } } });
    expect(t('testTab.commands.open' as never)).toBe('Open it');
    expect(t('testTab.commands.close' as never)).toBe('Close it');
    expect(t('testTab.page.title' as never)).toBe('The page');
  });

  it('loads a module once, and again after a failed load', async () => {
    let calls = 0;
    const load = () => {
      calls += 1;
      return calls === 1 ? Promise.reject(new Error('offline')) : Promise.resolve({ lazyTab: { title: 'Loaded' } });
    };
    await expect(loadCopy(load)).rejects.toThrow('offline');
    await loadCopy(load);
    await loadCopy(load);
    expect(calls).toBe(2);
    expect(t('lazyTab.title' as never)).toBe('Loaded');
  });
});
