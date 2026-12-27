/**
 * The settings dialog is the kit's `wide` window: centred, never wider than its cap, and its content reaches the
 * dialog's edge (no empty band between the content column and the dialog's inner edge). Screenshots go to
 * SETTINGS_WIDTH_SHOTS when set.
 */
import { SAMPLE_PAGE, settingsDialog, settingsQuery } from './support.ts';
import { endpoint } from '../../harness/scenario.ts';
import { expect, test } from '../fixtures.ts';

const CAP_PX = 68 * 16;
const SIZES = [
  { name: '1920x1080', width: 1920, height: 1080 },
  { name: '1366x768', width: 1366, height: 768 },
  { name: 'phone-390x844', width: 390, height: 844 },
] as const;

for (const size of SIZES) {
  test(`settings dialog width · ${size.name}`, async ({ page, scenario }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    await scenario.goto(SAMPLE_PAGE, endpoint('getSettings', 'populated'), settingsQuery('general'));
    const dialog = settingsDialog(page);
    await expect(dialog).toBeVisible();
    await page.waitForTimeout(500);
    const m = await dialog.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      const innerRight = r.right - parseFloat(cs.paddingRight);
      const body = el.querySelector<HTMLElement>('[class*="pane-body"]');
      const pane = body?.parentElement ?? null;
      const b = body?.getBoundingClientRect();
      const p = pane?.getBoundingClientRect();
      return {
        left: r.left,
        right: r.right,
        width: r.width,
        innerRight,
        bodyRight: b?.right ?? null,
        paneRight: p?.right ?? null,
      };
    });
    expect(m.width).toBeLessThanOrEqual(CAP_PX + 1);
    if (size.width > 800) {
      expect(Math.abs(m.left - (size.width - m.right))).toBeLessThanOrEqual(2);
      expect(m.bodyRight).not.toBeNull();
      expect(m.innerRight - (m.bodyRight ?? 0)).toBeLessThanOrEqual(48);
      expect(m.innerRight - (m.paneRight ?? 0)).toBeLessThanOrEqual(48);
    } else {
      expect(m.width).toBeGreaterThanOrEqual(size.width - 1);
    }
    const dir = process.env['SETTINGS_WIDTH_SHOTS'];
    if (dir !== undefined) await page.screenshot({ path: `${dir}/${size.name}-${test.info().project.name}.png` });
  });
}
