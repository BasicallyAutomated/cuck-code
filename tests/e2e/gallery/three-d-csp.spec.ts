/**
 * The 3D views under the production CSP (`script-src 'self'`, no 'unsafe-eval'; `style-src 'self'`, no inline
 * styles; `connect-src` without blob: or data:), on the e2e build the preview server serves with the real security
 * headers. three.js and @react-three/fiber evaluate no code and style the canvas through CSSOM only; ModelViewer
 * parses a self-contained GLB with pictures through <img> on blob: URLs (docs/recipes/add-a-3d-view.md › CSP). This
 * spec proves it end to end: the 3D chunk loads and the sample model is parsed, the engine adds no <style> element,
 * there is no CSP violation (the `cspViolations` fixture fails any test that provokes one), and, where the browser's
 * WebGL can draw (tests/e2e/webgl.ts), both views draw, and a view whose context is lost pauses (the fallback over
 * it) and draws again once the browser restores it: a software GPU under load may reset every context at once, so
 * the spec waits for that to pass rather than assuming a context never drops.
 */
import type { Locator, Page } from '@playwright/test';
import { GALLERY_SECTION_PARAM } from '../../../src/app/route-paths.ts';
import { gallery as copy } from '../../../src/copy/en/gallery.ts';
import { ui } from '../../../src/copy/en/ui.ts';
import { expect, test, type ScenarioFixture } from '../fixtures.ts';
import { CANNOT_DRAW, canDrawWebGL, hasWebGL, NO_WEBGL } from '../webgl.ts';
import { openGallery } from './open.ts';

async function openSection(page: Page, scenario: ScenarioFixture) {
  const gallery = await openGallery(page, scenario, 'three-d');
  return gallery.locator('[data-gallery-section="three-d"]');
}

/**
 * Chromium blocks WebGL for a whole origin for a while after its GPU process reset a context ("domain blocking for
 * 3D APIs"), and the browser is shared by a worker's tests: on a host whose headless WebGL loses its contexts (the
 * EL9 host, tests/e2e/webgl.ts), an earlier gallery test's 3D view would leave this spec's page without WebGL. This
 * spec's worker launches its own Chromium without that block, so it asks about the app, not about earlier tests.
 */
test.use({
  launchOptions: [
    async ({ browserName }, use) => {
      await use(browserName === 'chromium' ? { args: ['--disable-domain-blocking-for-3d-apis'] } : {});
    },
    { scope: 'worker' },
  ],
});

type ViewState = 'drawing' | 'paused' | 'lost without the fallback' | 'fallback over a live context';

/** Each 3D view with a canvas: drawing (a live context), or paused (a lost context, the fallback laid over it). */
function viewStates(section: Locator): Promise<ViewState[]> {
  return section.locator('[data-ui="scene-3d"]').evaluateAll((frames) =>
    frames.flatMap((frame): ViewState[] => {
      const canvas = frame.querySelector<HTMLCanvasElement>('[data-ui="scene-3d-surface"] canvas');
      if (canvas === null) return [];
      const lost = canvas.getContext('webgl2')?.isContextLost() ?? true;
      const paused = frame.querySelector('[data-ui="scene-3d-fallback"][data-reason="lost"]') !== null;
      if (lost) return [paused ? 'paused' : 'lost without the fallback'];
      return [paused ? 'fallback over a live context' : 'drawing'];
    }),
  );
}

test.describe('3D views under the production CSP', () => {
  test('the 3D chunk loads and parses the model without inline styles, eval or a violation', async ({
    page,
    scenario,
    cspViolations,
  }) => {
    const section = await openSection(page, scenario);
    if (!(await hasWebGL(page))) {
      // The 3D chunk is never loaded. Every view says why instead, under the same CSP: no <style> element, no
      // violation (the question the product asks, checked rather than skipped).
      test.info().annotations.push({ type: 'no-webgl', description: NO_WEBGL });
      const views = section.locator('[data-ui="scene-3d"]');
      await expect(views.first()).toBeVisible({ timeout: 30_000 });
      // Both views (Scene3D and ModelViewer, at least) hold it. (The section also shows the fallback on its own, as a
      // specimen: so each view is checked for one inside it.)
      await expect
        .poll(
          () =>
            views.evaluateAll(
              (frames) =>
                frames.length >= 2 &&
                frames.every(
                  (frame) => frame.querySelector('[data-ui="scene-3d-fallback"][data-reason="unavailable"]') !== null,
                ),
            ),
          { message: 'every 3D view shows the "unavailable" fallback' },
        )
        .toBe(true);
      await expect(views.locator('[data-ui="scene-3d-fallback"][data-reason="unavailable"]').first()).toContainText(
        ui.threeD.fallback.unavailable.title,
      );
      expect(await page.evaluate(() => document.querySelectorAll('style').length)).toBe(0);
      await cspViolations.settle();
      expect(cspViolations.list()).toEqual([]);
      return;
    }
    // The model downloaded, was prepared and parsed by the 3D chunk: the viewer shows its figures. (Inside a
    // ModelViewer: the section's ModelStats specimen shows fixed figures from the first paint, so it proves nothing.)
    await expect(section.locator('[data-ui="model-viewer"] [data-ui="model-stats"]').first()).toContainText(
      ui.threeD.stats.triangles,
      { timeout: 30_000 },
    );
    // The refused specimen says why, in words, once it has parsed its own copy of the model (as slow as the first
    // under a loaded machine's software WebGL).
    await expect(section.getByText(ui.threeD.notice.tooComplex.title)).toBeVisible({ timeout: 30_000 });
    await expect(section.locator('[data-ui="scene-3d"][aria-busy="true"]')).toHaveCount(0, { timeout: 30_000 });

    const styles = await page.evaluate(() => document.querySelectorAll('style').length);
    expect(styles, 'no <style> element: the CSP would block it').toBe(0);
    await cspViolations.settle();
    expect(cspViolations.list()).toEqual([]);
  });

  test('Scene3D and ModelViewer draw, pause on a lost context and draw again once it is restored', async ({
    page,
    scenario,
    cspViolations,
  }) => {
    // Slow 3D starts, a GPU reset to wait out, then a forced loss and its restore.
    test.slow();
    // The probe runs before any 3D view exists (one made beside live views can cost them their contexts on a host
    // whose WebGL loses them), on a section without one: the 3D views, slow to start on a loaded machine's software
    // WebGL, are loaded once, for the test.
    await scenario.goto('gallery', undefined, { [GALLERY_SECTION_PARAM]: 'actions' });
    test.skip(!(await canDrawWebGL(page)), CANNOT_DRAW);
    const section = await openSection(page, scenario);
    const scene = section.getByRole('application', { name: copy.threeD.scene3D.label });
    const model = section.getByRole('application', { name: copy.threeD.modelViewer.label });
    await expect(scene).toBeVisible({ timeout: 30_000 });
    await expect(model).toBeVisible({ timeout: 30_000 });
    await expect(section.locator('[data-ui="scene-3d"][aria-busy="true"]')).toHaveCount(0, { timeout: 30_000 });
    // Every view is drawing, or paused under its fallback while the GPU resets; a paused one comes back on its own.
    const states = await viewStates(section);
    expect(states.length).toBeGreaterThanOrEqual(2);
    expect(
      states.every((state) => state === 'drawing' || state === 'paused'),
      states.join(', '),
    ).toBe(true);
    await expect.poll(() => viewStates(section), { timeout: 30_000 }).toEqual(states.map(() => 'drawing'));

    // A context lost on purpose (WEBGL_lose_context): the view pauses under the fallback, with Reload view… (The
    // frame is found by its surface's attributes: a paused surface is hidden, so out of the role queries.)
    const frame = section
      .locator('[data-ui="scene-3d"]')
      .filter({ has: page.locator(`[role="application"][aria-label="${copy.threeD.scene3D.label}"]`) });
    await frame.locator('canvas').evaluate((canvas) => {
      const lose = (canvas as HTMLCanvasElement).getContext('webgl2')?.getExtension('WEBGL_lose_context');
      if (lose === null || lose === undefined) throw new Error('no WEBGL_lose_context');
      Object.assign(window, { loseScene3D: lose });
      lose.loseContext();
    });
    const fallback = frame.locator('[data-ui="scene-3d-fallback"][data-reason="lost"]');
    await expect(fallback).toContainText(ui.threeD.fallback.lost.title);
    await expect(fallback.getByRole('button', { name: ui.threeD.fallback.retry })).toBeVisible();
    await expect(scene).toBeHidden();
    // …and draws again on the same canvas once the browser restores the context.
    await page.evaluate(() => {
      (window as unknown as { loseScene3D: WEBGL_lose_context }).loseScene3D.restoreContext();
    });
    await expect(fallback).toHaveCount(0);
    await expect(scene).toBeVisible();
    await expect.poll(() => viewStates(section), { timeout: 30_000 }).toEqual(states.map(() => 'drawing'));
    await cspViolations.settle();
    expect(cspViolations.list()).toEqual([]);
  });
});
