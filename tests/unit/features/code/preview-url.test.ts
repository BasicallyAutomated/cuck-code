/**
 * Previews inside AutoHUB (hub API 2.10): where a preview is framed from (src/features/code/views/preview/
 * preview-url.ts), and that the Preview tab is offered in the hub build too (its panel's `available`).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PreviewOpen } from '../../../../src/api/contract/index.ts';
import type { WorkspaceValue } from '../../../../src/features/code/state/workspace.ts';
import { panel, phonePanel } from '../../../../src/features/code/views/preview/panel.tsx';
import { HubPreviewUnavailable, previewTarget } from '../../../../src/features/code/views/preview/preview-url.ts';
import type { HubPreviewDoor, PlatformHub } from '../../../../src/platform/types.ts';

const OPENED: PreviewOpen = {
  url: '/pf/0b3a8c8e-4c1f-4a6e-9a43-1d2f3e4a5b6c/c/cap.mac/',
  expiresAt: '2026-11-29T12:00:00.000Z',
};
const APP_ENDS = Date.parse(OPENED.expiresAt);

const hubWith = (door: HubPreviewDoor): Pick<PlatformHub, 'previewDoor'> => ({
  previewDoor: () => Promise.resolve(door),
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('where a preview opens from', () => {
  it('on the app’s own page: the capability path on this origin, until the app’s capability ends', async () => {
    const target = await previewTarget({}, OPENED, 'https://10.20.12.6:47800/code/p-1');
    expect(target).toEqual({ url: `https://10.20.12.6:47800${OPENED.url}`, expiresAt: APP_ENDS });
  });

  it('inside AutoHUB: under the hub’s preview door, until the earlier of the two ends', async () => {
    const base = '/api/plugins/cuck/ui/preview/ci_x~1764400000000.1.mac';
    const hub = hubWith({ ok: true, base, expiresAt: APP_ENDS - 1000 }) as PlatformHub;
    const target = await previewTarget({ hub }, OPENED, 'https://hub.example/api/plugin-frames/cuck/app/code/p-1');
    expect(target.url).toBe(`https://hub.example${base}${OPENED.url}`);
    expect(target.expiresAt).toBe(APP_ENDS - 1000);
  });

  it('inside AutoHUB with no door: refused with the reason, never the app’s own path (negative control)', async () => {
    const hub = hubWith({ ok: false, reason: 'needs-update' }) as PlatformHub;
    await expect(previewTarget({ hub }, OPENED, 'https://hub.example/')).rejects.toEqual(
      new HubPreviewUnavailable('needs-update'),
    );
  });
});

describe('the Preview tab', () => {
  const workspace = (kind: 'server' | 'local') => ({ backend: { kind } }) as unknown as WorkspaceValue;

  it('is offered in the hub build, as on the app’s own page, on the server’s sandbox only', () => {
    for (const hub of [false, true]) {
      vi.stubGlobal('__HUB_BUILD__', hub);
      expect(panel.available?.(workspace('server')), String(hub)).toBe(true);
      expect(phonePanel.available?.(workspace('server')), String(hub)).toBe(true);
      expect(panel.available?.(workspace('local')), String(hub)).toBe(false);
    }
  });
});
