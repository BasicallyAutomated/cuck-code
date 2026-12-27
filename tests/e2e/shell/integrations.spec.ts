/**
 * The Integrations tab: the route × {loading, empty, error, populated} × {light, dark} matrix on its first view; each
 * view with axe and the data-ui check in both schemes; installing through the consent dialog; and the plugins view in
 * a CSP-enforcing build (plugins listed, the notice that they cannot run without a user-content origin).
 */
import { CAPABILITIES } from '../../../config/capabilities.ts';
import {
  INTEGRATIONS_VIEW_IDS,
  INTEGRATIONS_VIEW_PARAM,
  type IntegrationsViewId,
} from '../../../src/features/integrations/params.ts';
import { expect, test } from '../fixtures.ts';
import { describeRouteStates } from './route-states.ts';
import { en, featureEnabled, reapplyScheme, SCHEMES } from './support.ts';

test.skip(!featureEnabled('integrations'), 'the integrations feature is disabled in config/features.ts');

const VIEW_TEXT: Readonly<Record<IntegrationsViewId, { region: string; tab: string }>> = {
  directory: { region: en.integrations.directory.regionLabel, tab: en.integrations.views.directory },
  plugins: { region: en.integrations.plugins.regionLabel, tab: en.integrations.views.plugins },
};

const view = (id: IntegrationsViewId): Readonly<Record<string, string>> => ({ [INTEGRATIONS_VIEW_PARAM]: id });

if (INTEGRATIONS_VIEW_IDS[0] === 'directory') {
  describeRouteStates({
    id: 'integrations',
    title: en.shell.routes.integrations,
    region: en.integrations.directory.regionLabel,
    emptyText: en.integrations.directory.empty.title,
    errorTitle: en.integrations.directory.errorTitle,
    populatedRole: 'listitem',
  });
}

test.describe('views', () => {
  for (const scheme of SCHEMES) {
    test.describe(`${scheme} scheme`, () => {
      test.use({ colorScheme: scheme });
      for (const id of INTEGRATIONS_VIEW_IDS) {
        test(`${id}: populated, axe and data-ui`, async ({ page, scenario, a11y, dataUi }) => {
          await scenario.goto('integrations', null, view(id));
          await reapplyScheme(page, scheme);
          await expect(page.getByRole('tab', { name: VIEW_TEXT[id].tab })).toHaveAttribute('aria-selected', 'true');
          const region = page.getByRole('region', { name: VIEW_TEXT[id].region });
          await expect(region).toHaveAttribute('aria-busy', 'false');
          await expect(region.getByRole('listitem').first()).toBeVisible();
          await a11y.expectNoViolations();
          await dataUi.expectAllStamped();
        });
      }
    });
  }
});

test.describe('directory', () => {
  test.skip(!CAPABILITIES.integrations.directory, 'the directory is switched off');

  test('installs through the consent dialog: what it can do, Cancel first, then Allow', async ({
    page,
    scenario,
    a11y,
  }) => {
    await scenario.goto('integrations', null, view('directory'));
    const card = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: /Calendar sync/u }) });
    await card.getByRole('button', { name: en.integrations.common.install }).click();
    const consent = page.getByRole('dialog', { name: 'Allow Calendar sync?' });
    await expect(consent.getByText(en.platform.scopes.conversationsRead.title)).toBeVisible();
    await expect(consent.getByRole('button', { name: en.ui.consentDialog.cancel })).toBeFocused();
    await a11y.expectNoViolations();
    await consent.getByRole('button', { name: en.integrations.consent.allow }).click();
    await expect(consent).toBeHidden();
    await expect(card.getByText(en.integrations.common.installed)).toBeVisible();
  });
});

test.describe('plugins', () => {
  test.skip(!CAPABILITIES.plugins.runtime, 'plugins are switched off');

  test('lists the installed plugins; this build has no user-content origin, so they cannot run here', async ({
    page,
    scenario,
  }) => {
    await scenario.goto('integrations', null, view('plugins'));
    const list = page.getByRole('list', { name: en.integrations.plugins.listLabel });
    await expect(list.getByRole('heading', { name: /Word count/u })).toBeVisible();
    await expect(page.getByText(en.integrations.plugins.unavailable)).toBeVisible();
  });
});
