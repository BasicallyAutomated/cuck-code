/**
 * Settings › Connections › Hub connection with several AutoHUBs (accounts phase 4b; src/app/app-link/AppLinkSection.tsx)
 * end to end on the mock (the real MockBackend in api.worker; capability `code.localMode`, where the section is). The
 * populated dataset pairs two hubs: each is its own card, named by its heading, with its state and "Primary" on the
 * first only; a card's "Open this app inside <hub>" changes that hub; Unlink asks, naming the hub, and the other card
 * stays. "Pair another AutoHUB" refuses a hub already paired, beside its address, and pairs another as its own card.
 * With none paired the section is the pairing form.
 */
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { CONNECTED_APP_LINK, MOCK_APP_LINK_CODE, SECOND_APP_LINK } from '../../../src/mocks/app-link.mock.ts';
import { endpoint } from '../../harness/scenario.ts';
import { expect, test } from '../fixtures.ts';
import { en, fill, SAMPLE_PAGE, settingsDialog, settingsQuery } from './support.ts';

test.skip(
  !CAPABILITIES.code.enabled || !CAPABILITIES.code.localMode,
  'the hub connection is local mode’s (code.localMode in config/capabilities.ts)',
);

const NORTHWIND = CONNECTED_APP_LINK.hub?.name ?? '';
const HARBOR = SECOND_APP_LINK.hub?.name ?? '';
const CONNECTIONS = settingsQuery('connections');

test.describe('several AutoHUBs', () => {
  test('each paired hub is its own card; its switch is its own; one unlinked, the other stays', async ({
    page,
    scenario,
    a11y,
  }) => {
    await scenario.goto(SAMPLE_PAGE, null, CONNECTIONS);
    const hubs = settingsDialog(page).getByRole('list', { name: en.appLink.hubs.title });
    const northwind = hubs.getByRole('listitem', { name: NORTHWIND });
    const harbor = hubs.getByRole('listitem', { name: HARBOR });
    await expect(northwind.getByRole('heading', { name: NORTHWIND })).toBeVisible();
    await expect(northwind.getByText(CONNECTED_APP_LINK.hub?.url ?? '')).toBeVisible();
    await expect(northwind.getByText(en.appLink.state.connected)).toBeVisible();
    await expect(northwind.getByText(en.appLink.hubs.primary, { exact: true })).toBeVisible();
    await expect(harbor.getByText(SECOND_APP_LINK.hub?.url ?? '')).toBeVisible();
    await expect(harbor.getByText(en.appLink.state.reconnecting)).toBeVisible();
    await expect(harbor.getByText(en.appLink.hubs.primary, { exact: true })).toHaveCount(0);
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
    await a11y.expectNoViolations();

    const northwindSwitch = northwind.getByRole('switch', {
      name: fill(en.appLink.hostedUi.label, { hub: NORTHWIND }),
    });
    const harborSwitch = harbor.getByRole('switch', { name: fill(en.appLink.hostedUi.label, { hub: HARBOR }) });
    await expect(harborSwitch).not.toBeChecked();
    await harborSwitch.click();
    await expect(harborSwitch).toBeChecked();
    await expect(northwindSwitch).toBeChecked();

    await northwind.getByRole('button', { name: en.appLink.linked.unlink }).click();
    const confirm = page.getByRole('alertdialog');
    await expect(confirm.getByText(fill(en.appLink.unlinkConfirm.title, { hub: NORTHWIND }))).toBeVisible();
    await confirm.getByRole('button', { name: en.appLink.unlinkConfirm.confirm, exact: true }).click();
    await expect(northwind).toHaveCount(0);
    await expect(harbor).toBeVisible();
    await expect(harborSwitch).toBeChecked();
  });

  test('"Pair another AutoHUB": a hub already paired is said beside its address; another is its own card', async ({
    page,
    scenario,
  }) => {
    await scenario.goto(SAMPLE_PAGE, null, CONNECTIONS);
    const settings = settingsDialog(page);
    await settings.getByRole('button', { name: en.appLink.hubs.pairAnother }).click();
    const pair = page.getByRole('dialog', { name: en.appLink.hubs.pairAnother });
    const address = pair.getByRole('textbox', { name: en.appLink.pair.hubUrl });
    await address.fill(`${SECOND_APP_LINK.hub?.url ?? ''}/`);
    await pair.getByRole('textbox', { name: en.appLink.pair.code }).fill(MOCK_APP_LINK_CODE);
    await pair.getByRole('button', { name: en.appLink.pair.submit, exact: true }).click();
    await expect(pair.getByText(fill(en.appLink.pair.sameHub, { hub: HARBOR })).first()).toBeVisible();
    await expect(page.getByText(en.appLink.pair.failed)).toHaveCount(0);

    await address.fill('https://hub-c.example.org/api/plugins/acme');
    await pair.getByRole('button', { name: en.appLink.pair.submit, exact: true }).click();
    await expect(pair).toHaveCount(0);
    const hubs = settings.getByRole('list', { name: en.appLink.hubs.title });
    await expect(hubs.getByRole('listitem', { name: 'hub-c.example.org' })).toBeVisible();
    await expect(hubs.getByRole('listitem', { name: NORTHWIND })).toBeVisible();
    await expect(hubs.getByRole('listitem', { name: HARBOR })).toBeVisible();
  });

  test('none paired: the section is the pairing form', async ({ page, scenario }) => {
    await scenario.goto(SAMPLE_PAGE, endpoint('listAppLinks', 'empty'), CONNECTIONS);
    const settings = settingsDialog(page);
    await expect(settings.getByText(en.appLink.state.unlinked, { exact: true })).toBeVisible();
    await expect(settings.getByRole('textbox', { name: en.appLink.pair.hubUrl })).toBeVisible();
    await expect(settings.getByRole('list', { name: en.appLink.hubs.title })).toHaveCount(0);
    await expect(settings.getByRole('button', { name: en.appLink.hubs.pairAnother })).toHaveCount(0);
  });
});
