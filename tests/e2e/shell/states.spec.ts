/**
 * Shell surfaces in every state × {light, dark}, in every project (desktop → expanded layout, Pixel → compact): the
 * settings dialog's server-backed sections in each state of GET /v1/settings, and the not-found page; axe finds
 * nothing and every button/svg is a UI-library component (data-ui). Each feature's page runs the same matrix in
 * its own spec (`<id>.spec.ts`, ./route-states.ts); chat is covered by its own slice.
 */
import { DEFAULT_ROUTE_ID } from '../../../src/app/route-paths.ts';
import { endpoint } from '../../harness/scenario.ts';
import { expect, test } from '../fixtures.ts';
import {
  en,
  settingsDialog,
  SAMPLE_PAGE,
  settingsQuery,
  expectedShellColors,
  fill,
  reapplyScheme,
  SCHEMES,
  shellColors,
  STATES,
} from './support.ts';

// The OS scheme comes from the context option, re-asserted after each navigation (see reapplyScheme).
for (const scheme of SCHEMES) {
  test.describe(`${scheme} scheme`, () => {
    test.use({ colorScheme: scheme });

    // Settings is a dialog over any page: its server-backed sections in each state of GET /v1/settings, scanned
    // while the dialog is open (the page behind is the populated sample page).
    for (const state of STATES) {
      test(`settings dialog · ${state}`, async ({ page, scenario, a11y, dataUi }) => {
        await scenario.goto(SAMPLE_PAGE, endpoint('getSettings', state), settingsQuery('general'));
        await reapplyScheme(page, scheme);
        const dialog = settingsDialog(page);
        await expect(dialog).toBeVisible();
        // The dialog's title is its heading; the page's h1 stays the page's (behind the modal).
        await expect(dialog.getByRole('heading', { level: 2, name: en.shell.routes.settings })).toBeVisible();
        await expect(dialog.getByRole('heading', { level: 3, name: en.settings.general.title })).toBeVisible();

        // Chat's rows (the first of General's server-backed sections, each in its own load state).
        const region = dialog.getByRole('region', { name: en.settings.account.label }).first();
        await expect(region).toHaveAttribute('aria-busy', state === 'loading' ? 'true' : 'false');
        if (state === 'error') {
          await expect(region.getByRole('alert')).toContainText(en.settings.account.errorTitle);
          await expect(region.getByRole('button', { name: en.errors.retry })).toBeVisible();
        } else if (state !== 'loading') {
          // Populated, or the server defaults when the account has none stored ("empty"): the controls show.
          await expect(region.getByRole('switch').first()).toBeVisible();
        }

        await a11y.expectNoViolations();
        await dataUi.expectAllStamped();
      });
    }

    test('not found · unknown URL', async ({ page, scenario, a11y, dataUi }) => {
      await scenario.gotoPath('/this/page/does/not/exist');
      await reapplyScheme(page, scheme);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(en.shell.notFound.title);
      await expect(page.getByText(en.shell.notFound.heading)).toBeVisible();
      const home = page
        .getByRole('main')
        .getByRole('link', { name: fill(en.shell.notFound.action, { page: en.shell.routes[DEFAULT_ROUTE_ID] }) });
      await expect(home).toBeVisible();
      // The shell stays: navigation is still there.
      await expect(page.getByRole('navigation', { name: en.shell.primaryNav })).toBeVisible();
      expect(await shellColors(page)).toEqual(await expectedShellColors(page, scheme));
      await a11y.expectNoViolations();
      await dataUi.expectAllStamped();
    });
  });
}
