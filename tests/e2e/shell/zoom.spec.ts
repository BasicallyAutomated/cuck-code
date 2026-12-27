/**
 * Zoom on the web: the browser owns zoom, so the app neither intercepts Mod+= / Mod+- / Mod+0 nor offers a
 * control that would fight browser zoom — Settings explains how instead: the keys where a keyboard is the
 * primary input (fine pointer), pinch and the browser's text size on touch devices, which have no such keys.
 * (The Tauri side — webview zoom, the per-target shortcut bindings, persistence — is unit-tested in
 * tests/unit/theme/zoom.test.ts.)
 */
import { STORAGE_KEYS } from '../../../config/storage-keys.ts';
import { expect, test } from '../fixtures.ts';
import { en, openSettings, SAMPLE_PAGE } from './support.ts';

declare global {
  interface Window {
    __zoomKeyPrevented?: boolean[];
  }
}

test('web: zoom shortcuts reach the browser untouched and Settings shows guidance for the input at hand', async ({
  page,
  scenario,
  shortcuts,
}) => {
  await scenario.goto(SAMPLE_PAGE);
  await openSettings(page, 'appearance');
  await expect(page.getByRole('combobox', { name: en.settings.appearance.zoom.label })).toHaveCount(0);
  const fine = await page.evaluate(() => window.matchMedia('(pointer: fine)').matches);
  const { browser, browserTouch, shortcuts: chordsLabel } = en.settings.appearance.zoom;
  await expect(page.getByText(fine ? browser : browserTouch)).toBeVisible();
  await expect(page.getByText(fine ? browserTouch : browser)).toHaveCount(0);
  await expect(page.getByRole('group', { name: chordsLabel })).toHaveCount(fine ? 1 : 0);

  // Registered after the app's own window listener: sees the event once the app has had its say. Only the
  // chord's final key counts (the modifier's own keydown is never a shortcut).
  await page.evaluate(() => {
    const modifiers = new Set(['Control', 'Meta', 'Shift', 'Alt']);
    window.addEventListener('keydown', (event) => {
      if (!modifiers.has(event.key)) (window.__zoomKeyPrevented ??= []).push(event.defaultPrevented);
    });
  });
  for (const chord of ['Mod+=', 'Mod+-', 'Mod+0']) await shortcuts.press(chord);
  expect(await page.evaluate(() => window.__zoomKeyPrevented)).toEqual([false, false, false]);
  expect(await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEYS.zoom)).toBeNull();
});
