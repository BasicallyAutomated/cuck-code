/**
 * First-run onboarding (capability `code.localMode`; src/app/shell/onboarding/OnboardingGate.tsx): `?mock=` answers
 * `getOnboarding` with its `empty` variant (a fresh install). The form stands instead of the whole app (its h1
 * focused, no navigation, one main), a submit makes the admin and shows who is signed in, and "Open" lands in the
 * app. A set-up machine (the default variant) never sees it. Axe and the data-ui check on each screen.
 */
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { endpoint } from '../../harness/scenario.ts';
import { expect, test } from '../fixtures.ts';
import { en, SAMPLE_HEADING, SAMPLE_PAGE } from './support.ts';

const named = (text: string) => new RegExp(text.replace('{appName}', '.+'));
const startsWith = (text: string) => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, (special) => `\\${special}`)}`);

test.describe('first-run onboarding', () => {
  test.skip(!(CAPABILITIES.code.enabled && CAPABILITIES.code.localMode), 'code.localMode is off in this build');

  test('a fresh install: the form instead of the app, then the admin is made', async ({
    page,
    scenario,
    a11y,
    dataUi,
  }) => {
    await scenario.goto(SAMPLE_PAGE, endpoint('getOnboarding', 'empty'));
    const heading = page.getByRole('heading', { level: 1, name: named(en.onboarding.title) });
    await expect(heading).toBeVisible();
    await expect(heading).toBeFocused();
    await expect(page.getByRole('navigation')).toHaveCount(0);
    await expect(page.getByRole('main')).toHaveCount(1);
    await a11y.expectNoViolations();
    await dataUi.expectAllStamped();

    await page.getByLabel(startsWith(en.onboarding.form.displayName)).fill('Ada');
    await page.getByLabel(startsWith(en.onboarding.form.email)).fill('owner@example.com');
    await page.getByLabel(startsWith(en.onboarding.form.password)).fill('a long password');
    await page.getByLabel(startsWith(en.onboarding.form.confirm)).fill('a long password');
    await page.getByRole('button', { name: en.onboarding.form.submit }).click();

    const done = page.getByRole('heading', { level: 1, name: named(en.onboarding.done.title) });
    await expect(done).toBeVisible();
    await a11y.expectNoViolations();
    await dataUi.expectAllStamped();
    await page.getByRole('button', { name: named(en.onboarding.done.action) }).click();
    await expect(page.getByRole('heading', { level: 1, name: SAMPLE_HEADING })).toBeVisible();
  });

  test('a set-up machine goes straight to the app', async ({ page, scenario }) => {
    await scenario.goto(SAMPLE_PAGE);
    await expect(page.getByRole('heading', { level: 1, name: SAMPLE_HEADING })).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: named(en.onboarding.title) })).toHaveCount(0);
  });
});
