/**
 * The gallery settles on a slow machine. e2e-visual failed intermittently on loaded runners with every lazy part of the
 * page (`[data-lazy-pending]`: the mascot scenes, the rich-text editors, the filter bar) still on its fallback although
 * every chunk had loaded and no request was open: dozens of approval cards each ticked a state update a second, and on
 * a slow CPU those updates kept interrupting React's Suspense retry render, which has no expiry. A CPU throttled six
 * times reproduces it on any machine, so this proves the fix without waiting for a loaded one.
 */
import { expect, test } from '../fixtures.ts';
import { openGallery } from './open.ts';

test.describe('gallery: slow CPU', () => {
  test('every lazy part settles with the CPU throttled six times', async ({ page, scenario }, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium', 'CPU throttling is a Chromium DevTools feature.');
    test.setTimeout(120_000);
    const session = await page.context().newCDPSession(page);
    await session.send('Emulation.setCPUThrottlingRate', { rate: 6 });
    const gallery = await openGallery(page, scenario);
    await expect(gallery.locator('[data-lazy-pending]')).toHaveCount(0);
  });
});
