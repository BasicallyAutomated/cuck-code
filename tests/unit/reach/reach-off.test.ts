/**
 * Reach with every switch off: no `/l/` or `/share` route in a production build, no push or preferences section, no
 * service-worker part for push or shares (so no worker at all without the offline shell), and the web manifest
 * without `share_target`. With the switches on, the opposite (the manifest's share target posts to the worker).
 */
import { describe, expect, it, vi } from 'vitest';
import { brand } from '#brand';
import { buildRoutes } from '../../../src/app/router.tsx';
import { wantedParts } from '../../../src/app/offline/parts.ts';
import { SHELL_SETTINGS_SECTIONS } from '../../../src/app/shell/settings-sections.ts';
import { webManifest } from '../../../tools/vite-plugin-brand/assets.ts';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    reach: { deepLinks: false, shareTarget: false },
    offline: { shellCache: false },
  }),
);

const routeIds = (devSurfaces: boolean): (string | undefined)[] =>
  buildRoutes(devSurfaces)[0]?.children?.[0]?.children?.map((route) => route.id) ?? [];

describe('reach switched off', () => {
  it('routes no deep link and, in production, no share page', () => {
    expect(routeIds(false)).not.toContain('link');
    expect(routeIds(false)).not.toContain('share');
  });

  it('contributes no push or preferences section', () => {
    const ids = SHELL_SETTINGS_SECTIONS.map((section) => section.id);
    expect(ids).not.toContain('reach-push');
    expect(ids).not.toContain('reach-preferences');
  });

  it('wants no service-worker part (so the worker is removed)', () => {
    expect(wantedParts('')).toEqual([]);
  });

  it('the manifest has a share target only when asked', () => {
    expect(JSON.parse(webManifest(brand, [], '/'))).not.toHaveProperty('share_target');
    const shared = JSON.parse(webManifest(brand, [], '/', { share: true })) as { share_target?: { method?: string } };
    expect(shared.share_target?.method).toBe('POST');
  });
});
