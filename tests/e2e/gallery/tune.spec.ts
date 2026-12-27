/**
 * /__gallery?tune — the design tuning panel (dev and e2e builds only; docs/rebranding.md › Experimenting with
 * designs). Brand-independent: every expectation reads the active brand's own values off the page, so the rebrand
 * run (`pnpm check:rebrand`) passes too.
 *  - `?tune` opens the panel (a Sheet from the end edge, from the bottom on a phone); plain /__gallery has none;
 *  - a slider retunes a token on :root at once, Reset puts the build back, and the values survive a reload;
 *  - a colour that breaks the contrast policy shows the brand:check verdict;
 *  - "Copy as config" puts the changed fields on the clipboard and "Download as variant" hands over a variant file;
 *  - the open panel passes axe in both schemes, with every button a library element.
 */
import type { Locator, Page } from '@playwright/test';
import { GALLERY_TUNE_PARAM } from '../../../src/app/route-paths.ts';
import { gallery as copy } from '../../../src/copy/en/gallery.ts';
import { clipboardReader } from '../clipboard.ts';
import { expect, test, type ScenarioFixture } from '../fixtures.ts';
import { openGallery } from './open.ts';

const SKIP_VARIANTS = { tag: '@skip-variants' };

async function openTuner(page: Page, scenario: ScenarioFixture): Promise<Locator> {
  await openGallery(page, scenario, 'actions', { [GALLERY_TUNE_PARAM]: '' });
  const panel = page.getByRole('dialog', { name: copy.tune.title });
  await expect(panel).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  return panel;
}

const rootToken = (page: Page, name: string): Promise<string> =>
  page.evaluate((token) => getComputedStyle(document.documentElement).getPropertyValue(token).trim(), name);

test.describe('gallery tuning panel', () => {
  test(
    'opens only with ?tune, as an end sheet on wide layouts and a bottom sheet on a phone',
    SKIP_VARIANTS,
    async ({ page, scenario, isMobile }) => {
      await openGallery(page, scenario, 'actions');
      await expect(page.getByRole('button', { name: copy.tune.open })).toHaveCount(0);

      const panel = await openTuner(page, scenario);
      const box = await panel.boundingBox();
      const viewport = page.viewportSize();
      if (!box || !viewport) throw new Error('no layout');
      if (isMobile) {
        expect(Math.round(box.width)).toBe(viewport.width);
        expect(Math.round(box.y + box.height)).toBe(viewport.height);
      } else {
        expect(Math.round(box.x + box.width)).toBe(viewport.width);
        expect(box.width).toBeLessThan(viewport.width / 2);
      }

      // Closed, it stays closed after a reload; the launcher brings it back.
      await page.keyboard.press('Escape');
      await expect(panel).toBeHidden();
      await scenario.reload();
      await expect(page.getByRole('button', { name: copy.tune.open })).toBeVisible();
      await expect(panel).toBeHidden();
      await page.getByRole('button', { name: copy.tune.open }).click();
      await expect(panel).toBeVisible();
    },
  );

  test(
    'a slider retunes the token on :root at once; Reset restores the build',
    SKIP_VARIANTS,
    async ({ page, scenario }) => {
      const panel = await openTuner(page, scenario);
      const before = await rootToken(page, '--space-4');
      await panel.getByRole('button', { name: copy.tune.view.shape, exact: true }).click();
      const spacing = panel.getByRole('slider', { name: copy.tune.shape.spacing });
      await spacing.focus();
      await spacing.press('ArrowRight');
      await expect.poll(() => rootToken(page, '--space-4')).not.toBe(before);
      expect(Number.parseFloat(await rootToken(page, '--space-4'))).toBeGreaterThan(Number.parseFloat(before));

      // The values outlive a reload (sessionStorage), then Reset drops them.
      const tuned = await rootToken(page, '--space-4');
      await scenario.reload();
      await expect(page.getByRole('dialog', { name: copy.tune.title })).toBeVisible();
      await expect.poll(() => rootToken(page, '--space-4')).toBe(tuned);
      await page.getByRole('button', { name: copy.tune.save.reset }).click();
      await expect.poll(() => rootToken(page, '--space-4')).toBe(before);
      expect(await page.evaluate(() => document.adoptedStyleSheets.length)).toBe(0);
    },
  );

  test(
    'a colour that breaks the contrast policy shows the failing pairs',
    SKIP_VARIANTS,
    async ({ page, scenario }) => {
      const panel = await openTuner(page, scenario);
      await expect(panel.getByText(/All \d+ pairs meet their minimum/)).toBeVisible();
      // Text the colour of the page it sits on.
      const background = await panel.getByLabel(copy.tune.roles.bg, { exact: true }).inputValue();
      await panel.getByLabel(copy.tune.roles.fg, { exact: true }).fill(background);
      await expect(panel.getByText(/Below their minimum: \d+ of \d+ pairs/)).toBeVisible();
      await expect.poll(() => rootToken(page, '--color-fg')).toContain(background);
      await panel.getByRole('button', { name: copy.tune.contrast.show }).click();
      await expect(panel.getByText(/: fg on bg, 1\.00:1, needs 4\.5:1/)).toBeVisible();
    },
  );

  test(
    'Copy as config copies the changed fields; Download as variant hands over a variant file',
    SKIP_VARIANTS,
    async ({ page, scenario, context, browserName }) => {
      const copiedText = await clipboardReader(page, context, browserName);
      const panel = await openTuner(page, scenario);
      await panel.getByRole('button', { name: copy.tune.view.motion, exact: true }).click();
      const stroke = panel.getByRole('slider', { name: copy.tune.motion.stroke });
      await stroke.focus();
      await stroke.press('ArrowRight');

      await page.getByRole('button', { name: copy.tune.save.copy }).click();
      await expect(page.getByText(copy.tune.save.copied)).toBeVisible();
      const fragment = await copiedText();
      expect(fragment).toMatch(/^icon: \{ [^\n]*strokeWidth: [\d.]+[^\n]* \},$/);

      await panel.getByLabel(copy.tune.save.name).fill('Thicker Lines');
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: copy.tune.save.download }).click(),
      ]);
      expect(download.suggestedFilename()).toBe('thicker-lines.ts');
      const path = await download.path();
      const { readFile } = await import('node:fs/promises');
      const text = await readFile(path, 'utf8');
      expect(text).toContain("import { brand as base } from '../brand.config.ts';");
      expect(text).toMatch(/icon: \{\n\s+\.\.\.base\.icon,\n\s+strokeWidth: [\d.]+,/);
    },
  );

  for (const theme of ['light', 'dark'] as const) {
    test(`the open panel passes axe (${theme})`, SKIP_VARIANTS, async ({ page, scenario, a11y, dataUi }) => {
      await page.emulateMedia({ colorScheme: theme });
      const panel = await openTuner(page, scenario);
      await expect(panel.locator('[data-starting-style]')).toHaveCount(0);
      await a11y.expectNoViolations();
      await dataUi.expectAllStamped();
      await panel.getByRole('button', { name: copy.tune.view.shape, exact: true }).click();
      await a11y.expectNoViolations();
    });
  }
});
