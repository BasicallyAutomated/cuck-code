/**
 * `offline.shellCache` and `reach.shareTarget` on (both default off): the service worker's offline-shell and
 * share-target parts are wanted on every page load (no dev param needed), and the `/share` page is routed even in a
 * production build. Web push stays off, so its part is not wanted. Their off state: reach-off.test.ts.
 */
import { describe, expect, it, vi } from 'vitest';
import { buildRoutes } from '../../../src/app/router.tsx';
import { shareTargetWanted, shellCacheWanted, wantedParts } from '../../../src/app/offline/parts.ts';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    reach: { deepLinks: false, shareTarget: true },
    offline: { shellCache: true },
  }),
);

const routeIds = (devSurfaces: boolean): (string | undefined)[] =>
  buildRoutes(devSurfaces)[0]?.children?.[0]?.children?.map((route) => route.id) ?? [];

describe('offline shell and share target on', () => {
  it('wants the offline-shell and share-target worker parts without any dev param', () => {
    expect(shellCacheWanted('')).toBe(true);
    expect(shareTargetWanted('')).toBe(true);
    expect(wantedParts('')).toEqual(['shellCache', 'shareTarget']);
  });

  it('routes the share page in a production build', () => {
    expect(routeIds(false)).toContain('share');
    expect(routeIds(false)).not.toContain('link');
  });
});
