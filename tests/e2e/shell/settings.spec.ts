/**
 * Settings saves end to end (real MockBackend in api.worker, real toast), in the settings dialog opened from the
 * profile picture: optimistic switch, rollback + toast when the PATCH fails (`updateSettings:error`), and a kept
 * value when it succeeds (across navigation to another page); and About's open-source licences dialog over settings.
 * The pages are samples derived from config/features.ts. (Toasts over the bottom tabs and focus under the sticky
 * header are checked on the Lab's Manage view, in lab.spec.ts.)
 */
import { endpoint } from '../../harness/scenario.ts';
import { expect, test } from '../fixtures.ts';
import { clickNavDestination, en, openSettings, SAMPLE_PAGE, SAMPLE_PAGES, settingsDialog } from './support.ts';

test('a failed save rolls the control back and says so', async ({ page, scenario }) => {
  await scenario.goto(SAMPLE_PAGE, endpoint('updateSettings', 'error'));
  const dialog = await openSettings(page, 'general');
  const control = dialog.getByRole('switch', { name: en.settings.general.sendOnEnter.label });
  await expect(control).toBeVisible();
  const before = await control.isChecked();

  await control.click();
  // The toast (the toast system also mirrors its text into a live region for screen readers).
  await expect(page.getByText(en.settings.account.saveFailed).filter({ visible: true }).first()).toBeVisible();
  await expect(control).toBeChecked({ checked: before });
});

test('a successful save keeps the new value across navigation', async ({ page, scenario }) => {
  const [from, to] = SAMPLE_PAGES;
  test.skip(from === undefined || to === undefined, 'needs two enabled pages besides chat');
  if (from === undefined || to === undefined) return;
  await scenario.goto(from);
  let dialog = await openSettings(page, 'general');
  const control = dialog.getByRole('switch', { name: en.settings.general.showTimestamps.label });
  await expect(control).toBeVisible();
  const before = await control.isChecked();

  await control.click();
  await expect(control).toBeChecked({ checked: !before });
  await expect(page.getByText(en.settings.account.saveFailed)).toHaveCount(0);

  // Close, leave through the primary nav (client-side), reopen: the saved value is still there.
  await dialog.getByRole('button', { name: en.ui.dialog.close }).click();
  await expect(settingsDialog(page)).toHaveCount(0);
  await clickNavDestination(page, to);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(en.shell.routes[to]);
  dialog = await openSettings(page, 'general');
  await expect(dialog.getByRole('switch', { name: en.settings.general.showTimestamps.label })).toBeChecked({
    checked: !before,
  });
});

test('About › Open-source licences shows the third-party notices, and closing returns to settings', async ({
  page,
  scenario,
}) => {
  await scenario.goto(SAMPLE_PAGE);
  const settings = await openSettings(page, 'general');
  const open = settings.getByRole('button', { name: en.settings.about.licences.open });
  await open.click();
  const dialog = page.getByRole('dialog', { name: en.settings.about.licences.title });
  await expect(dialog).toBeVisible();
  // The notices chunk loads on demand; its text starts with the generated file's header.
  const notices = dialog.getByRole('region', { name: en.settings.about.licences.text });
  await expect(notices).toContainText('THIRD-PARTY SOFTWARE NOTICES');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(settingsDialog(page)).toBeVisible();
  await expect(open).toBeFocused();
});
