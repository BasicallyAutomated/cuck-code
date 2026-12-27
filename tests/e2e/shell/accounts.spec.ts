/**
 * Accounts on the mock (phases 2e and 2f; capability `code.localMode`): the profile menu starts with the organizations
 * this device can act in, "Personal" and the sample Northwind, the current one (Personal) ticked; Settings › People
 * (the sample person is the install's owner, one of its admins) lists the mock's people with what they are; adding a
 * person shows them in the list with a toast. Axe on the menu, the section and the dialog.
 */
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { DIRECTORY_PEOPLE } from '../../../src/mocks/directory.mock.ts';
import { SHARED_ORGANIZATION } from '../../../src/mocks/organizations.mock.ts';
import { expect, test } from '../fixtures.ts';
import { en, fill, openSettings, profileControl, SAMPLE_PAGE } from './support.ts';

const startsWith = (text: string) => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, (special) => `\\${special}`)}`);

test.describe('accounts', () => {
  test.skip(!(CAPABILITIES.code.enabled && CAPABILITIES.code.localMode), 'code.localMode is off in this build');

  test('the profile menu lists Personal and the organizations, the current one ticked', async ({
    page,
    scenario,
    a11y,
  }) => {
    await scenario.goto(SAMPLE_PAGE);
    await expect(profileControl(page)).toHaveCount(1);
    await profileControl(page).click();
    const menu = page.getByRole('menu');
    const personal = menu.getByRole('menuitemcheckbox', { name: en.shell.account.personal });
    await expect(personal).toBeVisible();
    await expect(personal).toHaveAttribute('aria-checked', 'true');
    await expect(menu.getByRole('menuitemcheckbox', { name: SHARED_ORGANIZATION.name })).toHaveAttribute(
      'aria-checked',
      'false',
    );
    // The menu as it was follows: Settings is still there.
    await expect(menu.getByRole('menuitem', { name: en.shell.account.settings })).toBeVisible();
    await a11y.expectNoViolations();
  });

  test('Settings › People lists the people of the mock with what they are', async ({ page, scenario, a11y }) => {
    await scenario.goto(SAMPLE_PAGE);
    const dialog = await openSettings(page, 'general');
    const list = dialog.getByRole('list', { name: en.accounts.people.listLabel });
    await expect(list).toBeVisible();
    for (const person of DIRECTORY_PEOPLE) {
      await expect(list.getByText(person.displayName, { exact: true })).toBeVisible();
    }
    await expect(list.getByText(en.accounts.people.badges.owner, { exact: true })).toBeVisible();
    await expect(list.getByText(en.accounts.people.badges.disabled, { exact: true })).toBeVisible();
    await a11y.expectNoViolations();
  });

  test('adding a person shows them in the list', async ({ page, scenario, a11y }) => {
    await scenario.goto(SAMPLE_PAGE);
    const settings = await openSettings(page, 'general');
    await settings.getByRole('button', { name: en.accounts.people.add }).click();
    const dialog = page.getByRole('dialog', { name: en.accounts.people.addDialog.title });
    await expect(dialog).toBeVisible();
    await a11y.expectNoViolations();
    await dialog.getByLabel(startsWith(en.accounts.people.addDialog.name)).fill('Mary Jackson');
    await dialog.getByLabel(startsWith(en.accounts.people.addDialog.email)).fill('mary.jackson@example.com');
    await dialog.getByLabel(startsWith(en.accounts.people.addDialog.password)).fill('a long first password');
    await dialog.getByLabel(startsWith(en.accounts.people.addDialog.confirm)).fill('a long first password');
    await dialog.getByRole('button', { name: en.accounts.people.addDialog.submit }).click();
    await expect(dialog).toHaveCount(0);
    const list = settings.getByRole('list', { name: en.accounts.people.listLabel });
    await expect(list.getByText('Mary Jackson', { exact: true })).toBeVisible();
    await expect(page.getByText(fill(en.accounts.people.done.added, { name: 'Mary Jackson' }))).toBeVisible();
  });
});
