/**
 * The person's time zone (2026-12-12): a browser in Chicago sets it by itself (the app saves the browser's zone while none was set), and
 * Settings › General › Time zone shows it and keeps a change.
 */
import { expect, test } from '../fixtures.ts';
import { en, openSettings, SAMPLE_PAGE } from './support.ts';

test.use({ timezoneId: 'America/Chicago' });

test('a Chicago browser sets America/Chicago, shown in Settings and changeable', async ({ page, scenario }) => {
  await scenario.goto(SAMPLE_PAGE);
  const dialog = await openSettings(page, 'general');
  const zone = dialog.getByRole('combobox', { name: en.settings.region.timeZone.label });
  await expect(zone).toBeVisible();
  await expect(zone).toHaveValue('America/Chicago');
  await zone.selectOption('America/New_York');
  await expect(zone).toHaveValue('America/New_York');
  await page.keyboard.press('Escape');
  const again = await openSettings(page, 'general');
  await expect(again.getByRole('combobox', { name: en.settings.region.timeZone.label })).toHaveValue(
    'America/New_York',
  );
});
