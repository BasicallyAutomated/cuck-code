/**
 * The notification center (capability `notifications.center`): the bell (in every page's header since A2.40) carries
 * the unread count; it opens the list (a popover, a bottom sheet on phones) with the unread rows
 * marked in words; marking one read lowers the count, marking all read clears it. Axe and the data-ui check with
 * the list open, and in its empty state.
 */
import type { Locator, Page } from '@playwright/test';
import { endpoint } from '../../harness/scenario.ts';
import { expect, test } from '../fixtures.ts';
import { en, SAMPLE_PAGE } from './support.ts';

const bell = (page: Page): Locator =>
  page
    .getByRole('button', { name: new RegExp(`^(${en.shell.notifications.open}|${en.shell.notifications.openRail})$`) })
    .filter({ visible: true });
/** How the bell's count is described: a header IconButton's badge (every layout, A2.40). */
function described(_page: Page, count: number): string {
  const forms = en.ui.countBadge.unread;
  return (count === 1 ? forms.one : forms.other).replace('{count}', String(count));
}
const unreadRows = (panel: Locator): Locator =>
  panel.getByRole('button', { name: new RegExp(`^${en.ui.notificationList.unread} `) });

test.describe('notification center', () => {
  test('read and unread; marking one, then all, read updates the count', async ({ page, scenario, a11y, dataUi }) => {
    await scenario.goto(SAMPLE_PAGE);
    const control = bell(page);
    await expect(control).toHaveAccessibleDescription(described(page, 2));
    await control.click();
    const panel = page.getByRole('dialog', { name: en.shell.notifications.title });
    await expect(panel).toBeVisible();
    const list = panel.getByRole('list', { name: en.shell.notifications.listLabel });
    await expect(list.getByRole('listitem')).toHaveCount(4);
    await expect(unreadRows(panel)).toHaveCount(2);
    await a11y.expectNoViolations();
    await dataUi.expectAllStamped();

    const markOne = panel.getByRole('button', {
      name: en.ui.notificationList.markRead.replace('{title}', 'Jordan Okafor mentioned you'),
    });
    await markOne.click();
    await expect(unreadRows(panel)).toHaveCount(1);
    // Focus moved to the row it marked, never to the page.
    await expect(page.locator('body')).not.toBeFocused();

    await panel.getByRole('button', { name: en.shell.notifications.markAllRead }).click();
    await expect(unreadRows(panel)).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(bell(page)).not.toHaveAccessibleDescription(described(page, 1));
    await expect(bell(page)).toBeFocused();
  });

  test('empty: all caught up', async ({ page, scenario, a11y, dataUi }) => {
    await scenario.goto(SAMPLE_PAGE, {
      endpoints: {
        ...endpoint('listNotifications', 'empty').endpoints,
        ...endpoint('getNotificationCount', 'empty').endpoints,
      },
    });
    await bell(page).click();
    const panel = page.getByRole('dialog', { name: en.shell.notifications.title });
    await expect(panel.getByText(en.shell.notifications.empty.title)).toBeVisible();
    await a11y.expectNoViolations();
    await dataUi.expectAllStamped();
  });
});
