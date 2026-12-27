/**
 * The welcome inside AutoHUB (accounts phase 4a, capability `code.localMode`; src/app/shell/onboarding/HubWelcomeGate.tsx):
 * `?mock=getHubWelcome:empty` answers that an AutoHUB person new here is on the page. The welcome stands instead of the
 * whole app (its h1 focused, no navigation, one main) with its two choices; a new account opens the app; linking says
 * a wrong email or password plainly, then opens the app with the right one. A new account refused as taken
 * (`completeHubWelcome:errorOnce`, the mock's 409) asks the welcome again, which then offers only linking. Axe and the
 * data-ui check on each screen. Nobody new (the default) never sees it.
 */
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { MOCK_PERSON } from '../../../src/mocks/person.mock.ts';
import { HUB_WELCOMES } from '../../../src/mocks/auth.mock.ts';
import { endpoint } from '../../harness/scenario.ts';
import { expect, test } from '../fixtures.ts';
import { en, fill, SAMPLE_HEADING, SAMPLE_PAGE } from './support.ts';

const startsWith = (text: string) => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, (special) => `\\${special}`)}`);
const copy = en.hubWelcome;

test.describe('the welcome inside AutoHUB', () => {
  test.skip(!(CAPABILITIES.code.enabled && CAPABILITIES.code.localMode), 'code.localMode is off in this build');

  test('a new AutoHUB person: the welcome instead of the app, then a new account opens it', async ({
    page,
    scenario,
    a11y,
    dataUi,
  }) => {
    await scenario.goto(SAMPLE_PAGE, endpoint('getHubWelcome', 'empty'));
    const heading = page.getByRole('heading', {
      level: 1,
      name: fill(copy.title, { name: HUB_WELCOMES.newPerson.name }),
    });
    await expect(heading).toBeVisible();
    await expect(heading).toBeFocused();
    await expect(page.getByRole('navigation')).toHaveCount(0);
    await expect(page.getByRole('main')).toHaveCount(1);
    const create = page.getByRole('region', { name: fill(copy.create.title) });
    await expect(create.getByText(HUB_WELCOMES.newPerson.email)).toBeVisible();
    await expect(page.getByRole('region', { name: copy.link.title })).toBeVisible();
    await a11y.expectNoViolations();
    await dataUi.expectAllStamped();

    await page.getByRole('button', { name: copy.create.action }).click();
    await expect(page.getByRole('heading', { level: 1, name: SAMPLE_HEADING })).toBeVisible();
    await expect(heading).toHaveCount(0);
  });

  test('linking: a wrong email or password is said plainly, the right one opens the app', async ({
    page,
    scenario,
  }) => {
    await scenario.goto(SAMPLE_PAGE, endpoint('getHubWelcome', 'empty'));
    const email = page.getByLabel(startsWith(copy.link.email));
    await email.fill('nobody@example.com');
    await page.getByLabel(startsWith(copy.link.password)).fill('a password');
    await page.getByRole('button', { name: copy.link.action }).click();
    await expect(page.getByText(copy.link.wrong)).toBeVisible();

    await email.fill(MOCK_PERSON.email);
    await page.getByRole('button', { name: copy.link.action }).click();
    await expect(page.getByRole('heading', { level: 1, name: SAMPLE_HEADING })).toBeVisible();
  });

  test('a new account refused as taken: only linking is offered, with the reason', async ({ page, scenario, a11y }) => {
    await scenario.goto(SAMPLE_PAGE, {
      endpoints: { getHubWelcome: { variant: 'empty' }, completeHubWelcome: { variant: 'errorOnce' } },
    });
    const createButton = page.getByRole('button', { name: copy.create.action });
    await createButton.click();
    await expect(page.getByText(fill(copy.create.taken, { email: HUB_WELCOMES.addressTaken.email }))).toBeVisible();
    await expect(createButton).toBeDisabled();
    await expect(page.getByLabel(startsWith(copy.link.email))).toHaveValue(HUB_WELCOMES.addressTaken.email);
    await a11y.expectNoViolations();

    await page.getByLabel(startsWith(copy.link.password)).fill('my password');
    await page.getByRole('button', { name: copy.link.action }).click();
    await expect(page.getByRole('heading', { level: 1, name: SAMPLE_HEADING })).toBeVisible();
  });

  test('nobody new: straight to the app', async ({ page, scenario }) => {
    await scenario.goto(SAMPLE_PAGE);
    await expect(page.getByRole('heading', { level: 1, name: SAMPLE_HEADING })).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: startsWith(fill(copy.titleUnnamed)) })).toHaveCount(0);
  });
});
