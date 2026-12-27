/**
 * Dev-only routes (the gallery) must not exist in production builds — not even as an unreachable lazy chunk.
 *
 * buildRoutes() already leaves them out of the router, but a bundler keeps every `import()` it can see: an
 * unconditional `load: () => import('…/dev-gallery/route.tsx')` ships the whole gallery as a chunk. So a
 * dev-only entry's `load` must pick its implementation from `__DEV_SURFACES__` when its module is evaluated
 * (a literal `false` in production, so the import is dead code). The unit project injects Vite `define`s as
 * globals at runtime, so a fresh module evaluated after `vi.stubGlobal` sees the branch production bakes in.
 * The built output itself is checked by scripts/check-thread-boundaries.ts (dev-surface scan).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RouteDef } from '../../../src/app/routes.ts';

const GALLERY_MODULE = '../../../src/features/dev-gallery/route.tsx';

afterEach(() => {
  vi.doUnmock(GALLERY_MODULE);
  vi.unstubAllGlobals();
  vi.resetModules();
});

/**
 * Evaluates routes.ts and every feature manifest with the given flag, with the gallery module replaced by a probe
 * that records loads.
 */
async function loadRegistry(devSurfaces: boolean) {
  vi.stubGlobal('__DEV_SURFACES__', devSurfaces);
  vi.resetModules();
  const galleryLoaded = vi.fn<() => void>();
  vi.doMock(GALLERY_MODULE, () => {
    galleryLoaded();
    return { Component: () => null };
  });
  const { CORE_ROUTES } = await import('../../../src/app/routes.ts');
  const { FEATURE_REGISTRY } = await import('../../../src/app/features/registry.ts');
  const all: readonly RouteDef[] = [
    ...CORE_ROUTES,
    ...Object.values(FEATURE_REGISTRY).flatMap((manifest) => manifest.routes),
  ];
  const devOnly = all.filter((route) => route.devOnly === true);
  const gallery = CORE_ROUTES.find((route) => route.id === 'gallery');
  if (gallery === undefined) throw new Error('no gallery route');
  return { devOnly, gallery, galleryLoaded };
}

describe('dev-only route modules', () => {
  it('the registry still marks the gallery dev-only (the guard below would otherwise test nothing)', async () => {
    const { devOnly } = await loadRegistry(false);
    expect(devOnly.map((route) => route.id)).toContain('gallery');
  });

  it('production (__DEV_SURFACES__ = false): a dev-only load never imports its module', async () => {
    const { devOnly, galleryLoaded } = await loadRegistry(false);
    for (const route of devOnly) {
      await expect(
        route.load(),
        `${route.id}: a dev-only load must be \`__DEV_SURFACES__ ? () => import(…) : () => Promise.reject(…)\``,
      ).rejects.toThrow();
    }
    expect(galleryLoaded).not.toHaveBeenCalled();
  });

  it('dev and e2e builds (__DEV_SURFACES__ = true): the gallery module loads', async () => {
    const { gallery, galleryLoaded } = await loadRegistry(true);
    const module = await gallery.load();
    expect(module.Component).toBeTypeOf('function');
    expect(galleryLoaded).toHaveBeenCalledOnce();
  });
});
