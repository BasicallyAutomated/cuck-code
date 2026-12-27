/**
 * The English this page has so far: the start-up catalog (./en/core.ts), then each tab's catalog as it loads with
 * the tab (`registerCopy`, from its manifest's `copy` through `loadCopy`). ./index.ts reads it as the fallback of
 * every lookup. Kept apart from ./index.ts (no config, no brand), so a test setup can register catalogs before any
 * test's module mocks apply.
 */
import { enCore } from './en/core.ts';
import { mergeCatalog } from './merge.ts';
import type { CatalogModule } from './types.ts';

export const english: Record<string, unknown> = { ...enCore };

/**
 * Adds catalog modules (`{ finance: {…} }`: a tab's `src/copy/en/<id>.ts`) to the English this page has: what a
 * feature's manifest `copy` loads with its tab. A namespace the start-up catalog already has a part of (the tab's
 * manifest strings) is merged.
 */
export function registerCopy(modules: Readonly<Record<string, unknown>>): void {
  for (const [namespace, module] of Object.entries(modules)) {
    if (typeof module !== 'object' || module === null) continue;
    const known = english[namespace];
    english[namespace] =
      typeof known === 'object' && known !== null ? mergeCatalog(known, module as CatalogModule) : module;
  }
}

const loads = new WeakMap<() => Promise<Readonly<Record<string, unknown>>>, Promise<void>>();

/** Loads and registers a catalog module once per loader (a failed load is not kept: the next call tries again). */
export function loadCopy(load: () => Promise<Readonly<Record<string, unknown>>>): Promise<void> {
  const known = loads.get(load);
  if (known !== undefined) return known;
  const loading = load().then(registerCopy);
  loads.set(load, loading);
  loading.catch(() => {
    loads.delete(load);
  });
  return loading;
}
