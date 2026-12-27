/** The shared chat page at /shared (no token: what it is for): its h1, axe and the data-ui check in light and dark. */
import { expect, test } from '../fixtures.ts';
import { en, featureEnabled, reapplyScheme, SCHEMES } from './support.ts';

test.skip(!featureEnabled('shared'), 'the shared feature is disabled in config/features.ts');

for (const scheme of SCHEMES) {
  test.describe(`${scheme} scheme`, () => {
    test.use({ colorScheme: scheme });
    test('shared renders its h1 and passes axe and the data-ui check', async ({ page, scenario, a11y, dataUi }) => {
      await scenario.goto('shared');
      await reapplyScheme(page, scheme);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(en.shell.routes.shared);
      await expect(page.getByText(en.shared.empty.title)).toBeVisible();
      await a11y.expectNoViolations();
      await dataUi.expectAllStamped();
    });
  });
}
