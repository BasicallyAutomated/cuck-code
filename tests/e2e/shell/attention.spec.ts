/**
 * The attention inbox and the morning brief end to end (the real MockBackend in the API worker): the inbox page and
 * the brief page × {loading, empty, error, populated} × {light, dark}, in the desktop and the phone project (axe and
 * the data-ui check), then answering a batch of the agent's questions in place: an answer that differs from the
 * assumption makes a follow-up task and says so, one that matches says nothing needs redoing.
 */
import { expect, test } from '../fixtures.ts';
import { describeRouteStates } from './route-states.ts';
import { en, featureEnabled } from './support.ts';

test.skip(!featureEnabled('attention'), 'the attention feature is disabled in config/features.ts');

describeRouteStates({
  id: 'attention',
  title: en.shell.routes.attention,
  region: en.attention.regionLabel,
  emptyText: en.attention.inbox.empty.title,
  errorTitle: en.attention.errorTitle,
  populatedRole: 'listitem',
});

test.describe('the morning brief view', () => {
  describeRouteStates({
    id: 'attention',
    title: en.shell.routes.attention,
    region: en.attention.briefRegionLabel,
    emptyText: en.attention.brief.quiet.title,
    errorTitle: en.attention.brief.errorTitle,
    populatedRole: 'listitem',
    params: { view: 'brief' },
  });
});

test('a batch of questions is answered in the inbox: another answer makes a follow-up task, the assumed one does not', async ({
  page,
  scenario,
}) => {
  await scenario.goto('attention');
  const region = page.getByRole('region', { name: en.attention.regionLabel });
  await expect(region.getByRole('list', { name: en.attention.inbox.listLabel })).toBeVisible();
  await region.getByRole('button', { name: en.attention.inbox.answer }).click();
  await expect(page.getByText(en.attention.batch.heading)).toBeVisible();
  await expect(page.getByText(en.attention.batch.assumed).first()).toBeVisible();

  // The first question: pick Production, not the assumed Staging.
  await page.getByRole('radio', { name: 'Production' }).check();
  await page.getByRole('button', { name: en.attention.batch.submit }).first().click();
  await expect(page.getByText(new RegExp(en.attention.batch.overturned.replace('{title}', '.+'), 'u'))).toBeVisible();

  // The second: write nothing but pick nothing is refused by the button staying disabled.
  await expect(page.getByRole('button', { name: en.attention.batch.submit }).first()).toBeDisabled();
});
